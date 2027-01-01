import type { Clinic, Shift, TaskType } from './types';

/** 任務診預設規則（§3.3.1） */
export interface TaskRule {
  id: string;
  task: TaskType;
  /** 顯示名；多人＝輪流 */
  assignees: string[];
  frequency: 'weekly' | 'biweekly' | 'monthly' | 'per_session';
  /** 偏好時段（依序嘗試） */
  prefer: { weekday: number; shift: Shift }[];
  /** 只排在周醫師的診：special＝特約診、any＝周的任何診 */
  zhou: 'special' | 'any' | null;
  /** 行政診分段：前 N 週由 first 負責，之後由 rest */
  weekSplit: { firstWeeks: number; first: string; rest: string } | null;
  enabled: boolean;
}

export interface DemandSingleTier {
  maxExclusive: number | null; // 人數 < maxExclusive；null = 以上
  count: number;
  positions: string; // 說明文字
}

export interface AppSettings {
  shiftTimes: Record<Shift, string>;
  /** 每週固定休診（整日）的星期：0=日 … 6=六 */
  weeklyClosures: Record<Clinic, number[]>;
  /** 休息日規則 */
  restDay: Record<
    Clinic,
    {
      allowedWeekdays: number[]; // 可選為每週休息日的星期
      defaultWeekday: number | null; // 預設休息日（澤沛週三）
      monthlyLimits: Record<string, number>; // 星期 → 每月最多幾次（排休）
    }
  >;
  /** 兼職理想診數 ± 浮動 */
  parttimeFlex: number;
  /** 需求人數門檻 */
  demand: {
    dualThreshold: number; // 雙醫師 ≥ 此人數 → 4 人
    dualLow: number;
    dualHigh: number;
    single: DemandSingleTier[];
  };
  /** 匯出表尾（{parttime} 會代入兼職診數文字） */
  footerTemplate: string;
  /** 任務診預設 */
  taskRules: Record<Clinic, TaskRule[]>;
  /** 特休換算：一天幾小時、半天（一個診）幾小時 */
  leave: { hoursPerDay: number; halfDayHours: number };
}

/**
 * 任務診預設規則骨架：頻率與偏好時段是診所的固定作法，但**負責人留空**
 * （repo 公開，不放員工姓名）。實際負責人由「人員」頁「匯入資料檔」載入，或在設定頁填入。
 */
export const DEFAULT_TASK_RULES: Record<Clinic, TaskRule[]> = {
  ZF: [
    { id: 'zf-admin', task: 'admin', assignees: [], frequency: 'per_session', prefer: [], zhou: 'special', weekSplit: null, enabled: true },
    { id: 'zf-phone', task: 'phone', assignees: [], frequency: 'weekly', prefer: [{ weekday: 2, shift: 'EV' }, { weekday: 4, shift: 'EV' }, { weekday: 1, shift: 'EV' }], zhou: null, weekSplit: null, enabled: true },
    { id: 'zf-inv-tcm', task: 'inv_tcm', assignees: [], frequency: 'biweekly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 5, shift: 'EV' }], zhou: null, weekSplit: null, enabled: true },
    { id: 'zf-inv-supply', task: 'inv_supply', assignees: [], frequency: 'monthly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 5, shift: 'AM' }], zhou: null, weekSplit: null, enabled: true },
  ],
  ZP: [
    { id: 'zp-admin', task: 'admin', assignees: [], frequency: 'weekly', prefer: [{ weekday: 4, shift: 'AM' }, { weekday: 1, shift: 'PM' }, { weekday: 5, shift: 'PM' }], zhou: 'any', weekSplit: null, enabled: true },
    { id: 'zp-phone', task: 'phone', assignees: [], frequency: 'weekly', prefer: [{ weekday: 6, shift: 'PM' }, { weekday: 2, shift: 'PM' }], zhou: null, weekSplit: null, enabled: true },
    { id: 'zp-inv-tcm', task: 'inv_tcm', assignees: [], frequency: 'biweekly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 5, shift: 'PM' }], zhou: null, weekSplit: null, enabled: true },
    { id: 'zp-inv-supply', task: 'inv_supply', assignees: [], frequency: 'monthly', prefer: [{ weekday: 6, shift: 'AM' }, { weekday: 2, shift: 'PM' }], zhou: null, weekSplit: null, enabled: true },
  ],
};

export const DEFAULT_SETTINGS: AppSettings = {
  shiftTimes: { AM: '08:30-12:00', PM: '14:00-17:30', EV: '18:00-21:30' },
  weeklyClosures: { ZF: [0], ZP: [0, 3] },
  restDay: {
    ZF: { allowedWeekdays: [1, 2, 3, 4, 5], defaultWeekday: null, monthlyLimits: { '1': 1, '6': 1 } },
    ZP: { allowedWeekdays: [1, 2, 4, 5, 6], defaultWeekday: 3, monthlyLimits: { '6': 1 } },
  },
  parttimeFlex: 2,
  demand: {
    dualThreshold: 20,
    dualLow: 3,
    dualHigh: 4,
    single: [
      { maxExclusive: 10, count: 1, positions: '跑全場' },
      { maxExclusive: 15, count: 2, positions: '藥局(內場)、外場' },
      { maxExclusive: 25, count: 3, positions: '櫃台、藥局、外場' },
      { maxExclusive: null, count: 4, positions: '櫃台×2、藥局、外場' },
    ],
  },
  footerTemplate: '{parttime}(上班時間:8:30-12:00、2:00-5:30、6:00-9:30)',
  taskRules: DEFAULT_TASK_RULES,
  // 1/2 院長定案：看診外要提早開診與收拾，一天上班 8 小時、半天 4 小時
  leave: { hoursPerDay: 8, halfDayHours: 4 },
};

export const SETTINGS_KEY = 'app';

export function mergeSettings(partial: unknown): AppSettings {
  if (!partial || typeof partial !== 'object') return structuredClone(DEFAULT_SETTINGS);
  const p = partial as Partial<AppSettings>;
  return {
    ...structuredClone(DEFAULT_SETTINGS),
    ...p,
    shiftTimes: { ...DEFAULT_SETTINGS.shiftTimes, ...(p.shiftTimes ?? {}) },
    weeklyClosures: { ...DEFAULT_SETTINGS.weeklyClosures, ...(p.weeklyClosures ?? {}) },
    restDay: { ...DEFAULT_SETTINGS.restDay, ...(p.restDay ?? {}) },
    demand: { ...DEFAULT_SETTINGS.demand, ...(p.demand ?? {}) },
    taskRules: { ...structuredClone(DEFAULT_TASK_RULES), ...(p.taskRules ?? {}) },
    leave: { ...DEFAULT_SETTINGS.leave, ...(p.leave ?? {}) },
  };
}
