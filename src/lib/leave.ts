// 特休帳（1/2 院長定案）
// - 週年制：到職日起算，滿 6 個月 3 天（用到滿 1 年前一日）、滿 1 年 7 天、2 年 10、3–4 年 14、5–9 年 15、10 年起每年 +1 至 30。
// - 到期自動歸零（薪資結清另外算），新的一期自動給新額度；不用排程，餘額每次都從到職日算出來。
// - 單位：小時（一天 8、半天＝一個診 4，可在設定頁改），顯示「X 天 Y 小時」。
// - 餘額 ＝ 本期法定額度 ＋ 本期手動調整差額 － 已發布班表中落在本期的特休時數。
//   發布＝扣除、撤回發布＝自動加回（因為扣除是從「已發布」班表即時算的，沒有另外存一份）。
// - 兼職不入帳（依實際工時另計，公式日後再建）。
import type { LeaveAdjustment, Schedule, Shift, Staff } from './types';
import type { AppSettings } from './settings';
import { dateKey, daysInMonth, parseDateKey, todayKey } from './dates';
import { employmentOn, isClosed, isFullyClosed, parseLock } from './schedule';

export interface LeavePeriod {
  /** 第幾期：0＝滿 6 個月那半年，1＝滿 1 年起… */
  index: number;
  from: string;
  to: string;
  days: number;
}

/** 加 n 個月，日期超過該月天數時取月底（例 8/31 + 6 個月 → 2/28） */
export function addMonthsClamp(key: string, n: number): string {
  const { year, month, day } = parseDateKey(key);
  const d = new Date(year, month - 1 + n, 1);
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  return dateKey(y, m, Math.min(day, daysInMonth(y, m)));
}
export function addDays(key: string, n: number): string {
  const { year, month, day } = parseDateKey(key);
  const d = new Date(year, month - 1, day + n);
  return dateKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** 勞基法 §38 各期天數 */
export function leavePeriodDays(index: number): number {
  if (index <= 0) return 3;
  if (index === 1) return 7;
  if (index === 2) return 10;
  if (index < 5) return 14;
  if (index < 10) return 15;
  return Math.min(30, 15 + (index - 9));
}

export function leavePeriod(hire: string, index: number): LeavePeriod {
  const from = index === 0 ? addMonthsClamp(hire, 6) : addMonthsClamp(hire, 12 * index);
  const to = addDays(addMonthsClamp(hire, 12 * (index + 1)), -1);
  return { index, from, to, days: leavePeriodDays(index) };
}

/** 含該日期的週年期；未滿 6 個月回傳 null */
export function leavePeriodOn(hire: string, date: string): LeavePeriod | null {
  if (date < addMonthsClamp(hire, 6)) return null;
  for (let k = 0; k < 80; k++) {
    const p = leavePeriod(hire, k);
    if (date >= p.from && date <= p.to) return p;
  }
  return null;
}

export interface LeaveDeduction {
  scheduleId: string;
  yearMonth: string;
  scheduleName: string;
  date: string;
  /** null＝整天 */
  shift: Shift | null;
  hours: number;
}

/** 某版班表中某員的特休扣除明細。落在休診時段的不扣；兼職不入帳。 */
export function annualDeductions(schedule: Pick<Schedule, 'id' | 'year_month' | 'name' | 'data'>, staff: Staff, settings: AppSettings): LeaveDeduction[] {
  const out: LeaveDeduction[] = [];
  const suffix = '|' + staff.id;
  const data = schedule.data;
  for (const k in data.locks) {
    if (!k.endsWith(suffix)) continue;
    const date = k.slice(0, k.length - suffix.length);
    const { type, shift } = parseLock(data.locks[k]);
    if (type !== 'annual') continue;
    if (employmentOn(staff, date) === 'parttime') continue;
    if (shift) {
      if (isClosed(data, date, staff.home_clinic, shift)) continue;
      out.push({ scheduleId: schedule.id, yearMonth: schedule.year_month, scheduleName: schedule.name, date, shift, hours: settings.leave.halfDayHours });
    } else {
      if (isFullyClosed(data, date, staff.home_clinic)) continue;
      out.push({ scheduleId: schedule.id, yearMonth: schedule.year_month, scheduleName: schedule.name, date, shift: null, hours: settings.leave.hoursPerDay });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface PeriodSummary {
  period: LeavePeriod;
  entitlementHours: number;
  deductions: LeaveDeduction[];
  adjustments: LeaveAdjustment[];
  usedHours: number;
  adjustedHours: number;
  balanceHours: number;
}

export interface LeaveLedger {
  staff: Staff;
  hire: string;
  asOf: string;
  /** 本期（含 asOf）；未滿 6 個月為 null */
  current: PeriodSummary | null;
  /** 第一期起日（未滿 6 個月時顯示用） */
  firstFrom: string;
  /** 上一期結餘（已到期歸零，薪資另結） */
  prev: PeriodSummary | null;
  /** 下一期 */
  next: LeavePeriod;
}

/**
 * 算某員的特休帳。schedules 只看 is_published 的；兼職或未填到職日回傳 null。
 */
export function buildLedger(staff: Staff, schedules: Schedule[], adjustments: LeaveAdjustment[], settings: AppSettings, asOf = todayKey()): LeaveLedger | null {
  if (!staff.hire_date) return null;
  if (employmentOn(staff, asOf) === 'parttime') return null;
  const hire = staff.hire_date;
  const hpd = settings.leave.hoursPerDay;
  const allDed = schedules.filter((s) => s.is_published).flatMap((s) => annualDeductions(s, staff, settings));
  const own = adjustments.filter((a) => a.staff_id === staff.id);
  const summarize = (period: LeavePeriod): PeriodSummary => {
    const deductions = allDed.filter((d) => d.date >= period.from && d.date <= period.to);
    const adj = own.filter((a) => a.effective_date >= period.from && a.effective_date <= period.to).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const entitlementHours = period.days * hpd;
    const usedHours = round2(deductions.reduce((acc, d) => acc + d.hours, 0));
    const adjustedHours = round2(adj.reduce((acc, a) => acc + a.hours, 0));
    return { period, entitlementHours, deductions, adjustments: adj, usedHours, adjustedHours, balanceHours: round2(entitlementHours + adjustedHours - usedHours) };
  };
  const period = leavePeriodOn(hire, asOf);
  const current = period ? summarize(period) : null;
  const prev = period && period.index > 0 ? summarize(leavePeriod(hire, period.index - 1)) : null;
  const next = period ? leavePeriod(hire, period.index + 1) : leavePeriod(hire, 0);
  return { staff, hire, asOf, current, firstFrom: addMonthsClamp(hire, 6), prev, next };
}

export interface PublishPreviewRow {
  staff: Staff;
  period: LeavePeriod | null;
  deductions: LeaveDeduction[];
  hours: number;
  /** 發布前／後餘額（無到職日或未滿 6 個月為 null） */
  before: number | null;
  after: number | null;
}

/** 發布前預覽：本版各員的特休扣除與餘額變化（同一人跨兩期時會有兩列） */
export function publishPreview(schedule: Schedule, staffList: Staff[], published: Schedule[], adjustments: LeaveAdjustment[], settings: AppSettings): PublishPreviewRow[] {
  const rows: PublishPreviewRow[] = [];
  const others = published.filter((s) => s.is_published && s.id !== schedule.id);
  for (const st of staffList) {
    const ded = annualDeductions(schedule, st, settings);
    if (!ded.length) continue;
    const groups = new Map<string, { period: LeavePeriod | null; list: LeaveDeduction[] }>();
    for (const d of ded) {
      const p = st.hire_date ? leavePeriodOn(st.hire_date, d.date) : null;
      const key = p ? p.from : 'none';
      if (!groups.has(key)) groups.set(key, { period: p, list: [] });
      groups.get(key)!.list.push(d);
    }
    for (const g of groups.values()) {
      const hours = round2(g.list.reduce((acc, d) => acc + d.hours, 0));
      let before: number | null = null;
      if (g.period) {
        const led = buildLedger(st, others, adjustments, settings, g.list[0].date);
        before = led?.current?.balanceHours ?? null;
      }
      rows.push({ staff: st, period: g.period, deductions: g.list, hours, before, after: before === null ? null : round2(before - hours) });
    }
  }
  return rows.sort((a, b) => a.staff.home_clinic.localeCompare(b.staff.home_clinic) || a.staff.sort_order - b.staff.sort_order);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 「X 天 Y 小時」；負數前加「−」。小時非整數時顯示到小數 2 位（兼職換算用）。 */
export function fmtHours(h: number, hoursPerDay = 8): string {
  const neg = h < 0;
  const abs = Math.abs(h);
  const days = Math.floor(abs / hoursPerDay + 1e-9);
  const rem = round2(abs - days * hoursPerDay);
  const remText = rem > 0 ? `${Number.isInteger(rem) ? rem : rem.toFixed(2).replace(/0+$/, '')} 小時` : '';
  // 0 天 4 小時 → 「4 小時」；0 → 「0 天」
  const s = days === 0 && remText ? remText : `${days} 天${remText ? ' ' + remText : ''}`;
  return (neg ? '−' : '') + s;
}

/** 民國年月日 */
export function rocDate(key: string): string {
  const { year, month, day } = parseDateKey(key);
  return `${year - 1911}/${month}/${day}`;
}
