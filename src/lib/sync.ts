import { createStore, toast } from './store';
import { db, deviceId, type OutboxItem } from './db';
import { supabase, isNetworkError } from './supabase';
import { auth } from './auth';
import type { LeaveAdjustment, LocalSchedule, Profile, Schedule, SettingRow, Snapshot, Staff, Timetable } from './types';
import { nowIso } from './dates';
import type { AppSettings } from './settings';
import { SETTINGS_KEY } from './settings';

export interface ConflictInfo {
  scheduleId: string;
  serverRev: number;
  serverUpdatedAt: string;
}

export interface SyncState {
  online: boolean;
  syncing: boolean;
  lastSync: string | null;
  pending: number;
  error: string | null;
  conflicts: Record<string, ConflictInfo>;
  /** 本機資料有變動時遞增，供頁面重新讀取 Dexie */
  tick: number;
}

export const sync = createStore<SyncState>({
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  syncing: false,
  lastSync: null,
  pending: 0,
  error: null,
  conflicts: {},
  tick: 0,
});

export function bump() {
  sync.set((s) => ({ ...s, tick: s.tick + 1 }));
}

function canSync(): boolean {
  const a = auth.get();
  return Boolean(supabase) && a.status === 'authed' && !a.demo && sync.get().online;
}

let timer: number | null = null;

export function initSync(): void {
  window.addEventListener('online', () => {
    sync.set({ online: true });
    void syncNow();
  });
  window.addEventListener('offline', () => sync.set({ online: false }));
  window.addEventListener('focus', () => void syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow();
  });
  if (timer) window.clearInterval(timer);
  timer = window.setInterval(() => void syncNow(), 60_000);
  void refreshPending();
  auth.subscribe((a) => {
    if (a.status === 'authed' && !a.demo) void syncNow();
  });
}

export async function refreshPending(): Promise<void> {
  sync.set({ pending: await db.outbox.count() });
}

let running = false;
export async function syncNow(): Promise<void> {
  if (!canSync() || running) return;
  running = true;
  sync.set({ syncing: true, error: null });
  try {
    await flushOutbox();
    await pullAll();
    sync.set({ lastSync: nowIso() });
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (isNetworkError(e)) sync.set({ online: false });
    else sync.set({ error: msg });
  } finally {
    running = false;
    sync.set({ syncing: false });
    await refreshPending();
  }
}

// ---------- pull ----------
export async function pullAll(): Promise<void> {
  if (!supabase) return;
  const a = auth.get();
  const [staff, timetables, settings, schedules] = await Promise.all([
    supabase.from('sch_staff').select('*').then(unwrap<Staff>),
    supabase.from('sch_timetables').select('*').then(unwrap<Timetable>),
    supabase.from('sch_settings').select('*').then(unwrap<SettingRow>),
    supabase.from('sch_schedules').select('*').then(unwrap<Schedule>),
  ]);
  // 003_availability.sql 未跑時伺服器列沒有 availability 欄位：前端視為全部可上，提醒一次
  if (staff.length && !('availability' in staff[0])) warnAvailabilityColumn('column missing in pulled rows');
  let profiles: Profile[] = [];
  if (a.profile && (a.profile.role === 'owner' || a.profile.role === 'manager')) {
    profiles = await supabase.from('sch_profiles').select('*').then(unwrap<Profile>);
  }
  // 特休帳調整：資料表由 002_leave.sql 建立；還沒跑 migration 時不要讓整個同步失敗
  let adjustments: LeaveAdjustment[] | null = null;
  {
    const res = await supabase.from('sch_leave_adjustments').select('*');
    if (res.error) warnLeaveTable(res.error.message);
    else adjustments = ((res.data as LeaveAdjustment[]) ?? []).map((r) => ({ ...r, hours: Number(r.hours), result_hours: r.result_hours == null ? null : Number(r.result_hours) }));
  }

  const pendingKeys = new Set((await db.outbox.toArray()).map((o) => `${o.table}|${o.key}`));

  await db.transaction('rw', [db.staff, db.timetables, db.settings, db.schedules, db.profiles, db.leaveAdj], async () => {
    if (adjustments) {
      const serverAdjIds = new Set(adjustments.map((r) => r.id));
      for (const r of adjustments) if (!pendingKeys.has(`sch_leave_adjustments|${r.id}`)) await db.leaveAdj.put(r);
      for (const local of await db.leaveAdj.toArray()) {
        if (!serverAdjIds.has(local.id) && !pendingKeys.has(`sch_leave_adjustments|${local.id}`)) await db.leaveAdj.delete(local.id);
      }
    }
    // staff：以伺服器為準，但本機仍有待送出的不覆蓋
    const serverStaffIds = new Set(staff.map((s) => s.id));
    for (const s of staff) if (!pendingKeys.has(`sch_staff|${s.id}`)) await db.staff.put(s);
    for (const local of await db.staff.toArray()) {
      if (!serverStaffIds.has(local.id) && !pendingKeys.has(`sch_staff|${local.id}`)) await db.staff.delete(local.id);
    }
    const serverTtIds = new Set(timetables.map((t) => t.id));
    for (const t of timetables) if (!pendingKeys.has(`sch_timetables|${t.id}`)) await db.timetables.put(t);
    for (const local of await db.timetables.toArray()) {
      if (!serverTtIds.has(local.id) && !pendingKeys.has(`sch_timetables|${local.id}`)) await db.timetables.delete(local.id);
    }
    for (const row of settings) if (!pendingKeys.has(`sch_settings|${row.key}`)) await db.settings.put(row);
    if (profiles.length) {
      await db.profiles.clear();
      await db.profiles.bulkPut(profiles);
    }

    // schedules：後存者為準；本機 dirty 的先留著並標記衝突
    const conflicts: Record<string, ConflictInfo> = {};
    const serverIds = new Set(schedules.map((s) => s.id));
    for (const srv of schedules) {
      const local = await db.schedules.get(srv.id);
      if (!local) {
        await db.schedules.put({ ...srv, dirty: false, base_rev: srv.rev });
        continue;
      }
      if (srv.rev > local.rev) {
        if (local.dirty) {
          conflicts[srv.id] = { scheduleId: srv.id, serverRev: srv.rev, serverUpdatedAt: srv.updated_at };
          // 保留本機修改，但記住伺服器版本資訊（存檔時 base_rev 仍用舊值 → 伺服器端會回報 conflict）
          await db.schedules.put({ ...local, is_published: srv.is_published, published_at: srv.published_at ?? null, published_by: srv.published_by ?? null });
        } else {
          await db.schedules.put({ ...srv, dirty: false, base_rev: srv.rev });
        }
      } else if (!local.dirty) {
        // 同版本：同步 is_published 等中繼資料
        await db.schedules.put({ ...local, is_published: srv.is_published, published_at: srv.published_at ?? null, published_by: srv.published_by ?? null, name: srv.name });
      }
    }
    for (const local of await db.schedules.toArray()) {
      if (!serverIds.has(local.id) && local.base_rev > 0 && !local.dirty && !pendingKeys.has(`sch_schedules|${local.id}`)) {
        await db.schedules.delete(local.id);
      }
    }
    sync.set({ conflicts });
  });
  bump();
}

function unwrap<T>(res: { data: unknown; error: { message: string } | null }): T[] {
  if (res.error) throw new Error(res.error.message);
  return (res.data as T[]) ?? [];
}

let warnedLeaveTable = false;
function warnLeaveTable(msg: string) {
  if (warnedLeaveTable) return;
  warnedLeaveTable = true;
  console.warn('sch_leave_adjustments:', msg);
  toast('特休帳資料表尚未建立：請在 Supabase SQL Editor 執行 supabase/migrations/002_leave.sql（其他功能不受影響）', 'warn', 10000);
}
let warnedAvailability = false;
function warnAvailabilityColumn(msg: string) {
  if (warnedAvailability) return;
  warnedAvailability = true;
  console.warn('sch_staff.availability:', msg);
  toast('人員「可上時段」欄位尚未建立：請在 Supabase SQL Editor 執行 supabase/migrations/003_availability.sql（未執行前，可上時段只存在這台電腦）', 'warn', 10000);
}

// ---------- outbox ----------
export async function enqueue(item: Omit<OutboxItem, 'id' | 'created_at' | 'attempts'>): Promise<void> {
  if (auth.get().demo) return;
  // 同一 key 的 upsert 只保留最後一筆
  if (item.op === 'upsert' || item.op === 'save_schedule') {
    await db.outbox
      .where('key')
      .equals(item.key)
      .filter((o) => o.table === item.table && o.op === item.op)
      .delete();
  }
  await db.outbox.add({ ...item, created_at: nowIso(), attempts: 0 });
  await refreshPending();
  if (canSync()) void syncNow();
}

async function flushOutbox(): Promise<void> {
  if (!supabase) return;
  const items = await db.outbox.orderBy('id').toArray();
  for (const item of items) {
    try {
      await processItem(item);
      await db.outbox.delete(item.id!);
    } catch (e) {
      if (isNetworkError(e)) throw e; // 斷線：停止，下次再送
      const msg = (e as Error).message ?? String(e);
      const attempts = (item.attempts ?? 0) + 1;
      if (attempts >= 3) {
        await db.outbox.delete(item.id!);
        toast(`同步失敗已放棄：${describe(item)} — ${msg}`, 'error', 8000);
      } else {
        await db.outbox.update(item.id!, { attempts, last_error: msg });
        toast(`同步失敗（第 ${attempts} 次）：${describe(item)} — ${msg}`, 'warn', 6000);
      }
    }
  }
}

function describe(item: OutboxItem): string {
  const t: Record<string, string> = { sch_staff: '人員', sch_timetables: '門診時間表', sch_settings: '設定', sch_schedules: '班表', sch_leave_adjustments: '特休調整' };
  const o: Record<string, string> = { upsert: '儲存', delete: '刪除', save_schedule: '儲存', delete_schedule: '刪除', publish_schedule: '發布', unpublish_schedule: '撤回發布' };
  return `${t[item.table] ?? item.table} ${o[item.op] ?? item.op}`;
}

async function processItem(item: OutboxItem): Promise<void> {
  const sb = supabase!;
  switch (item.op) {
    case 'upsert': {
      const payload = item.payload as Record<string, unknown>;
      let { error } = await sb.from(item.table).upsert(payload);
      // 003 migration 未跑：sch_staff 沒有 availability 欄位 → 先不送這個欄位，其他資料照存
      if (error && item.table === 'sch_staff' && 'availability' in payload && /availability/i.test(error.message)) {
        warnAvailabilityColumn(error.message);
        const { availability: _a, ...rest } = payload;
        ({ error } = await sb.from(item.table).upsert(rest));
      }
      if (error) throw new Error(error.message);
      return;
    }
    case 'delete': {
      const col = item.table === 'sch_settings' ? 'key' : 'id';
      const { error } = await sb.from(item.table).delete().eq(col, item.key);
      if (error) throw new Error(error.message);
      return;
    }
    case 'save_schedule': {
      const p = item.payload as { id: string; year_month: string; name: string; data: unknown; base_rev: number; label: string | null };
      const { data, error } = await sb.rpc('sch_save_schedule', {
        p_id: p.id,
        p_year_month: p.year_month,
        p_name: p.name,
        p_data: p.data,
        p_base_rev: p.base_rev,
        p_device: deviceId(),
        p_label: p.label,
      });
      if (error) throw new Error(error.message);
      const res = data as { rev: number; conflict: boolean; overwritten_rev?: number; overwritten_at?: string };
      const local = await db.schedules.get(p.id);
      if (local) {
        const stillSame = JSON.stringify(local.data) === JSON.stringify(p.data);
        await db.schedules.put({ ...local, rev: res.rev, base_rev: res.rev, dirty: stillSame ? false : local.dirty, updated_at: nowIso() });
      }
      sync.set((s) => {
        const c = { ...s.conflicts };
        delete c[p.id];
        return { ...s, conflicts: c };
      });
      if (res.conflict) {
        toast(`已覆蓋另一台裝置儲存的版本（rev ${res.overwritten_rev}，已保留為快照，可在「快照」面板還原）`, 'warn', 9000);
      }
      bump();
      return;
    }
    case 'delete_schedule': {
      const { error } = await sb.from('sch_schedules').delete().eq('id', item.key);
      if (error) throw new Error(error.message);
      return;
    }
    case 'publish_schedule': {
      const { error } = await sb.rpc('sch_publish_schedule', { p_id: item.key });
      if (error) throw new Error(error.message);
      return;
    }
    case 'unpublish_schedule': {
      const { error } = await sb.rpc('sch_unpublish_schedule', { p_id: item.key });
      if (error) throw new Error(error.message);
      return;
    }
  }
}

// ---------- 高階操作 ----------
export async function saveStaff(s: Staff): Promise<void> {
  const row = { ...s, updated_at: nowIso() };
  await db.staff.put(row);
  bump();
  await enqueue({ op: 'upsert', table: 'sch_staff', key: row.id, payload: row });
}
export async function removeStaff(id: string): Promise<void> {
  await db.staff.delete(id);
  bump();
  await enqueue({ op: 'delete', table: 'sch_staff', key: id, payload: null });
}
export async function saveTimetable(t: Timetable): Promise<void> {
  const row = { ...t, updated_at: nowIso() };
  await db.timetables.put(row);
  bump();
  await enqueue({ op: 'upsert', table: 'sch_timetables', key: row.id, payload: row });
}
export async function removeTimetable(id: string): Promise<void> {
  await db.timetables.delete(id);
  bump();
  await enqueue({ op: 'delete', table: 'sch_timetables', key: id, payload: null });
}
export async function saveSettings(value: AppSettings): Promise<void> {
  const row: SettingRow = { key: SETTINGS_KEY, value, updated_at: nowIso() };
  await db.settings.put(row);
  bump();
  await enqueue({ op: 'upsert', table: 'sch_settings', key: SETTINGS_KEY, payload: row });
}

/** 本機暫存（自動存），不送雲端 */
export async function stashSchedule(s: LocalSchedule): Promise<void> {
  await db.schedules.put({ ...s, dirty: true, updated_at: nowIso() });
}

/** 正式存檔：寫雲端（離線則排入待送） */
export async function commitSchedule(id: string, label: string | null = null): Promise<void> {
  const local = await db.schedules.get(id);
  if (!local) return;
  if (auth.get().demo) {
    await db.schedules.put({ ...local, dirty: false, rev: local.rev + 1, base_rev: local.rev + 1 });
    await db.snapshots.put({ id: crypto.randomUUID(), schedule_id: id, rev: local.rev + 1, data: local.data, saved_at: nowIso(), saved_by: 'demo', device_id: deviceId(), label });
    bump();
    return;
  }
  await enqueue({
    op: 'save_schedule',
    table: 'sch_schedules',
    key: id,
    payload: { id, year_month: local.year_month, name: local.name, data: local.data, base_rev: local.base_rev, label },
  });
}

export async function removeSchedule(id: string): Promise<void> {
  const local = await db.schedules.get(id);
  await db.schedules.delete(id);
  await db.snapshots.where('schedule_id').equals(id).delete();
  bump();
  if (local && local.base_rev > 0) await enqueue({ op: 'delete_schedule', table: 'sch_schedules', key: id, payload: null });
}

/**
 * 發布＝設為正式版（員工看得到）＋鎖成唯讀＋特休從餘額扣除。
 * 同月只能有一版正式版；已有的要先「撤回發布」（UI 與伺服器 RPC 都會擋）。
 */
export async function publishSchedule(id: string): Promise<void> {
  const local = await db.schedules.get(id);
  if (!local) return;
  const me = auth.get().profile?.id ?? null;
  const siblings = await db.schedules.where('year_month').equals(local.year_month).toArray();
  for (const s of siblings) {
    const on = s.id === id;
    await db.schedules.put({ ...s, is_published: on, published_at: on ? nowIso() : null, published_by: on ? me : null });
  }
  bump();
  await enqueue({ op: 'publish_schedule', table: 'sch_schedules', key: id, payload: null });
}

/** 撤回發布：版本回到可編輯，已扣的特休自動加回（餘額是從已發布班表即時算的） */
export async function unpublishSchedule(id: string): Promise<void> {
  const local = await db.schedules.get(id);
  if (!local) return;
  await db.schedules.put({ ...local, is_published: false, published_at: null, published_by: null });
  bump();
  await enqueue({ op: 'unpublish_schedule', table: 'sch_schedules', key: id, payload: null });
}

// ---------- 特休帳手動調整 ----------
export async function saveLeaveAdjustment(a: LeaveAdjustment): Promise<void> {
  await db.leaveAdj.put(a);
  bump();
  await enqueue({ op: 'upsert', table: 'sch_leave_adjustments', key: a.id, payload: a });
}
export async function removeLeaveAdjustment(id: string): Promise<void> {
  await db.leaveAdj.delete(id);
  bump();
  await enqueue({ op: 'delete', table: 'sch_leave_adjustments', key: id, payload: null });
}

export async function fetchSnapshots(scheduleId: string): Promise<Snapshot[]> {
  if (canSync()) {
    try {
      const { data, error } = await supabase!
        .from('sch_schedule_snapshots')
        .select('*')
        .eq('schedule_id', scheduleId)
        .order('rev', { ascending: false })
        .limit(80);
      if (!error && data) {
        await db.snapshots.where('schedule_id').equals(scheduleId).delete();
        await db.snapshots.bulkPut(data as Snapshot[]);
      }
    } catch {
      /* offline → 用本機 */
    }
  }
  const list = await db.snapshots.where('schedule_id').equals(scheduleId).toArray();
  return list.sort((a, b) => b.rev - a.rev);
}

/** 捨棄本機修改、改用雲端版本 */
export async function discardLocal(scheduleId: string): Promise<void> {
  if (!supabase) return;
  const { data, error } = await supabase.from('sch_schedules').select('*').eq('id', scheduleId).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) {
    const srv = data as Schedule;
    await db.schedules.put({ ...srv, dirty: false, base_rev: srv.rev });
  } else {
    await db.schedules.delete(scheduleId);
  }
  sync.set((s) => {
    const c = { ...s.conflicts };
    delete c[scheduleId];
    return { ...s, conflicts: c };
  });
  bump();
}
