// 資料檔匯入／匯出：人員名單、任務診規則、醫師姓名
// 員工姓名不放在程式碼裡（repo 公開），改由私密 JSON 資料檔載入。
import { db } from './db';
import type { Clinic, Staff, Timetable } from './types';
import { CLINICS } from './types';
import { mergeSettings, SETTINGS_KEY, type AppSettings, type TaskRule } from './settings';
import { saveSettings, saveStaff, saveTimetable } from './sync';
import { makeStaff, type StaffInput } from './seed';
import { downloadBlob } from './backup';
import { nowIso } from './dates';

export interface DataBundle {
  version: 1;
  exported_at?: string;
  /** 人員；有 id 或同姓名者會更新，否則新增 */
  staff?: StaffInput[];
  /** 任務診預設規則（assignees 用班表顯示名） */
  taskRules?: Partial<Record<Clinic, TaskRule[]>>;
  /** 醫師代號 → 姓名，套用到所有門診時間表 */
  doctors?: { key: string; name: string }[];
}

export interface ImportResult {
  created: number;
  updated: number;
  rules: boolean;
  doctors: number;
  errors: string[];
}

export async function exportBundle(): Promise<DataBundle> {
  const staff = await db.staff.toArray();
  const row = await db.settings.get(SETTINGS_KEY);
  const settings = mergeSettings(row?.value);
  const tts = (await db.timetables.toArray()).sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  const latest = tts[tts.length - 1];
  return {
    version: 1,
    exported_at: nowIso(),
    staff: staff
      .sort((a, b) => a.home_clinic.localeCompare(b.home_clinic) || a.sort_order - b.sort_order)
      .map(({ updated_at: _u, ...rest }) => rest),
    taskRules: settings.taskRules,
    doctors: latest?.doctors ?? [],
  };
}

export function downloadBundle(b: DataBundle): void {
  const blob = new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `排班系統資料檔_${new Date().toISOString().slice(0, 10)}.json`);
}

export async function importBundle(raw: unknown): Promise<ImportResult> {
  const res: ImportResult = { created: 0, updated: 0, rules: false, doctors: 0, errors: [] };
  if (!raw || typeof raw !== 'object') {
    res.errors.push('不是有效的 JSON 物件');
    return res;
  }
  const b = raw as DataBundle;

  if (Array.isArray(b.staff)) {
    const existing = await db.staff.toArray();
    const byId = new Map(existing.map((s) => [s.id, s]));
    const byName = new Map(existing.map((s) => [s.name, s]));
    let i = existing.length;
    for (const p of b.staff) {
      if (!p || !p.name || !p.short_name || !p.home_clinic || !p.job_type) {
        res.errors.push(`人員資料不完整：${JSON.stringify(p ?? null).slice(0, 80)}`);
        continue;
      }
      if (!CLINICS.includes(p.home_clinic)) {
        res.errors.push(`${p.name}：主院代碼錯誤「${p.home_clinic}」（應為 ZF 或 ZP）`);
        continue;
      }
      const old = (p.id ? byId.get(p.id) : undefined) ?? byName.get(p.name);
      if (old) {
        const merged: Staff = { ...old, ...p, id: old.id, updated_at: nowIso() };
        await saveStaff(merged);
        res.updated++;
      } else {
        await saveStaff(makeStaff(p, i++));
        res.created++;
      }
    }
  }

  if (b.taskRules && typeof b.taskRules === 'object') {
    const row = await db.settings.get(SETTINGS_KEY);
    const s: AppSettings = mergeSettings(row?.value);
    let changed = false;
    for (const c of CLINICS) {
      const list = b.taskRules[c];
      if (Array.isArray(list)) {
        s.taskRules[c] = list;
        changed = true;
      }
    }
    if (changed) {
      await saveSettings(s);
      res.rules = true;
    }
  }

  if (Array.isArray(b.doctors) && b.doctors.length) {
    const tts = await db.timetables.toArray();
    if (tts.length === 0) {
      res.errors.push('尚無門診時間表，醫師姓名未套用：請先到「門診時間表」頁建立預設，再匯入一次');
    }
    const names = new Map(b.doctors.map((d) => [d.key, d.name]));
    for (const t of tts) {
      const doctors = t.doctors.map((d) => ({ ...d, name: names.get(d.key) ?? d.name }));
      for (const d of b.doctors) if (!doctors.some((x) => x.key === d.key)) doctors.push({ key: d.key, name: d.name });
      if (JSON.stringify(doctors) !== JSON.stringify(t.doctors)) {
        const next: Timetable = { ...t, doctors };
        await saveTimetable(next);
        res.doctors++;
      }
    }
  }
  return res;
}
