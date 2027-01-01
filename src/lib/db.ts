import Dexie, { type Table } from 'dexie';
import type { LeaveAdjustment, LocalSchedule, Profile, SettingRow, Snapshot, Staff, Timetable } from './types';

export interface OutboxItem {
  id?: number;
  op: 'upsert' | 'delete' | 'save_schedule' | 'delete_schedule' | 'publish_schedule' | 'unpublish_schedule';
  table: 'sch_staff' | 'sch_timetables' | 'sch_settings' | 'sch_schedules' | 'sch_leave_adjustments';
  key: string;
  payload: unknown;
  created_at: string;
  attempts: number;
  last_error?: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

class SchDB extends Dexie {
  staff!: Table<Staff, string>;
  profiles!: Table<Profile, string>;
  timetables!: Table<Timetable, string>;
  schedules!: Table<LocalSchedule, string>;
  snapshots!: Table<Snapshot, string>;
  settings!: Table<SettingRow, string>;
  outbox!: Table<OutboxItem, number>;
  meta!: Table<MetaRow, string>;
  leaveAdj!: Table<LeaveAdjustment, string>;

  constructor() {
    super('clinic-scheduler');
    this.version(1).stores({
      staff: 'id, home_clinic, sort_order, is_active',
      profiles: 'id, username',
      timetables: 'id, effective_from',
      schedules: 'id, year_month, [year_month+name], dirty',
      snapshots: 'id, schedule_id, [schedule_id+rev]',
      settings: 'key',
      outbox: '++id, op, table, key',
      meta: 'key',
    });
    // v2：特休帳手動調整
    this.version(2).stores({
      leaveAdj: 'id, staff_id, effective_date',
    });
  }
}

export const db = new SchDB();

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export function deviceId(): string {
  let id = localStorage.getItem('sch.deviceId');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('sch.deviceId', id);
  }
  return id;
}

export async function wipeLocalData(): Promise<void> {
  await db.transaction('rw', [db.staff, db.profiles, db.timetables, db.schedules, db.snapshots, db.settings, db.outbox, db.meta, db.leaveAdj], async () => {
    await Promise.all([
      db.staff.clear(),
      db.profiles.clear(),
      db.timetables.clear(),
      db.schedules.clear(),
      db.snapshots.clear(),
      db.settings.clear(),
      db.outbox.clear(),
      db.leaveAdj.clear(),
      db.meta.where('key').notEqual('backupDir').delete(),
    ]);
  });
}
