// 領域型別（與 Supabase 資料表 sch_* 對應）

export type Clinic = 'ZF' | 'ZP';
export const CLINICS: Clinic[] = ['ZF', 'ZP'];
export const CLINIC_NAME: Record<Clinic, string> = { ZF: '澤豐', ZP: '澤沛' };
export const CLINIC_CHAR: Record<Clinic, string> = { ZF: '豐', ZP: '沛' };
export function otherClinic(c: Clinic): Clinic {
  return c === 'ZF' ? 'ZP' : 'ZF';
}

export type Shift = 'AM' | 'PM' | 'EV';
export const SHIFTS: Shift[] = ['AM', 'PM', 'EV'];
export const SHIFT_NAME: Record<Shift, string> = { AM: '早診', PM: '午診', EV: '晚診' };
export const SHIFT_SHORT: Record<Shift, string> = { AM: '早', PM: '午', EV: '晚' };

export type Position = 'pharmacy' | 'counter' | 'floor' | 'room2' | 'admin';
export const POSITION_NAME: Record<Position, string> = {
  pharmacy: '藥局',
  counter: '櫃台',
  floor: '外場',
  room2: '2診',
  admin: '行政',
};

export type Role = 'owner' | 'manager' | 'staff';
export const ROLE_NAME: Record<Role, string> = { owner: '院長', manager: '主管', staff: '員工' };

export type JobType = 'nurse' | 'assistant' | 'supervisor';
export const JOB_NAME: Record<JobType, string> = { nurse: '護理師', assistant: '助理', supervisor: '主管' };

export type EmploymentType = 'fulltime' | 'parttime';
export const EMPLOYMENT_NAME: Record<EmploymentType, string> = { fulltime: '正職', parttime: '兼職' };

export interface EmploymentPeriod {
  type: EmploymentType;
  from: string; // YYYY-MM-DD（含）
}

/** 可上時段（常規限制）；運算一律經 lib/availability.ts 的 availabilityOf() */
export interface Availability {
  /** 可上的時段 `${weekday}|${shift}`（weekday 0=日…6=六）；null＝全部可上 */
  allowed: string[] | null;
  /** 每日最多幾診；null＝依身分（兼職 1、正職 2） */
  max_per_day: number | null;
  /** 文字說明（給排班的人看） */
  note: string;
}

export interface Staff {
  id: string;
  name: string;
  short_name: string; // 班表顯示名（2 字）
  home_clinic: Clinic;
  job_type: JobType;
  employment: EmploymentPeriod[]; // 依 from 遞增
  hire_date: string | null;
  leave_date: string | null;
  can_cross_clinic: boolean;
  auto_schedule: boolean;
  parttime_ideal_sessions: number | null;
  training_from: string | null;
  training_to: string | null;
  color: string; // #RRGGBB，休息日標示；'' = 無顏色（兼職不排休息日，預設空白）
  availability: Availability; // 可上時段（003 migration 前的舊列可能沒有，讀取請用 availabilityOf()）
  is_active: boolean;
  sort_order: number;
  note: string | null;
  updated_at: string;
}

export interface Profile {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  home_clinic: Clinic | null;
  editable_clinics: Clinic[];
  staff_id: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

/** 任務診（放在「行政」格） */
export type TaskType = 'admin' | 'phone' | 'inv_tcm' | 'inv_supply' | 'inv_tcm_big' | 'inv_supply_big';
export const TASK_TYPES: TaskType[] = ['admin', 'phone', 'inv_tcm', 'inv_supply', 'inv_tcm_big', 'inv_supply_big'];
export const TASK_NAME: Record<TaskType, string> = {
  admin: '行政診',
  phone: '電話關懷',
  inv_tcm: '科中盤點',
  inv_supply: '衛材盤點',
  inv_tcm_big: '科中大盤點',
  inv_supply_big: '衛材大盤點',
};
export const TASK_SHORT: Record<TaskType, string> = { admin: '行政', phone: '電關', inv_tcm: '科盤', inv_supply: '衛盤', inv_tcm_big: '科(大)', inv_supply_big: '衛(大)' };
export const TASK_COLOR: Record<TaskType, string> = {
  admin: '#FFCC00',
  phone: '#FFFF00',
  inv_tcm: '#FF99FF',
  inv_supply: '#FF99FF',
  inv_tcm_big: '#FF99FF',
  inv_supply_big: '#FF99FF',
};

export type LockType = 'rest' | 'annual' | 'leave';
export const LOCK_NAME: Record<LockType, string> = { rest: '休息日', annual: '特休', leave: '請假' };
/** 可以只鎖半天（一個診）的鎖定類型 */
export type PartialLockType = 'annual' | 'leave';
/**
 * 鎖定值：`'rest' | 'annual' | 'leave'` ＝ 整天；`'annual:AM'` 之類 ＝ 只鎖該診（半天特休／半天請假）。
 * 半天＝一個診，特休以 settings.leave.halfDayHours 計。
 */
export type LockValue = LockType | `${PartialLockType}:${Shift}`;

export interface ScheduleData {
  /** `${date}|${clinic}|${shift}|${position}` → staffIds（最多 2 人） */
  cells: Record<string, string[]>;
  /** `${date}|${staffId}` → 鎖定（整天或半天，見 LockValue） */
  locks: Record<string, LockValue>;
  /** `${date}|${clinic}` → 休診的診別 */
  closed: Record<string, Shift[]>;
  /** `${date}|${clinic}` → 手動備註（接在自動備註後） */
  notes: Record<string, string>;
  /** 任務診：cell key → 任務類型（只用於「行政」格） */
  tasks?: Record<string, TaskType>;
  /** 表尾文字（可留空用預設） */
  footer?: string;
}

export interface Schedule {
  id: string;
  year_month: string; // YYYY-MM
  name: string; // 版本名：原 / 改 / 改2 …
  data: ScheduleData;
  rev: number;
  /** 正式版（已發布）：員工看得到、版本唯讀、特休已從餘額扣除；同月最多一版 */
  is_published: boolean;
  published_at?: string | null;
  published_by?: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
}

/**
 * 特休帳手動調整（院長／主管「強制設定剩餘」）。餘額＝法定額度＋本期調整－已發布班表的特休時數，
 * 所以調整只記差額（小時），並保留調整後餘額與原因供稽核。
 */
export interface LeaveAdjustment {
  id: string;
  staff_id: string;
  /** 生效日（決定歸屬哪一個週年期） */
  effective_date: string;
  /** 差額（小時；正＝加、負＝減） */
  hours: number;
  /** 調整當下設定成的餘額（小時），純紀錄 */
  result_hours: number | null;
  reason: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
}

/** 本機才有的欄位 */
export interface LocalSchedule extends Schedule {
  dirty: boolean;
  base_rev: number;
}

export interface Snapshot {
  id: string;
  schedule_id: string;
  rev: number;
  data: ScheduleData;
  saved_at: string;
  saved_by: string | null;
  device_id: string | null;
  label: string | null;
}

export interface TimetableSession {
  doctor: string; // 醫師姓（周/胡/林/蔣）
  special?: boolean; // 特約
}

export interface Timetable {
  id: string;
  effective_from: string; // YYYY-MM-DD
  doctors: { key: string; name: string }[];
  /** `${clinic}|${weekday 0-6}|${shift}` → 醫師列表（空陣列＝無診） */
  sessions: Record<string, TimetableSession[]>;
  note: string | null;
  updated_at: string;
}

export interface SettingRow {
  key: string;
  value: unknown;
  updated_at?: string;
}

export interface Issue {
  severity: 'error' | 'warn' | 'info';
  date?: string;
  clinic?: Clinic;
  shift?: Shift;
  staffId?: string;
  message: string;
}
