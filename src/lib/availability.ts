// 可上時段（常規限制，1/2 院長定案）
// - 每人一張「星期 × 診別」勾選表：allowed = null 代表全部可上（預設）；否則列出可上的 `${weekday}|${shift}`（weekday 0=日…6=六）。
// - 每日最多幾診：max_per_day = null 代表依身分（兼職 1、正職 2）。
// - 文字說明 note 給排班的人看。
// - 排到時段外：編輯器只給黃色警示，選人下拉仍可選但排最後並標「時段外」（臨時支援用）；之後的排班引擎視為硬限制。
// - 所有人都有這個欄位（正職、主管預設全部可上）。
import type { Availability, EmploymentType, Shift, Staff } from './types';
import { SHIFTS, SHIFT_SHORT } from './types';
import { WEEKDAY_ZH, weekdayOf } from './dates';

/** 顯示順序：週一～週六、週日 */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function slotKey(weekday: number, shift: Shift): string {
  return `${weekday}|${shift}`;
}
export function allSlots(): string[] {
  const out: string[] = [];
  for (const wd of WEEKDAY_ORDER) for (const sh of SHIFTS) out.push(slotKey(wd, sh));
  return out;
}
export function defaultAvailability(): Availability {
  return { allowed: null, max_per_day: null, note: '' };
}

/** 舊資料／尚未跑 003 migration 的列沒有這個欄位（或是 {}），一律視為全部可上 */
export function availabilityOf(s: Pick<Staff, 'availability'>): Availability {
  const a = s.availability as Partial<Availability> | null | undefined;
  if (!a || typeof a !== 'object') return defaultAvailability();
  return {
    allowed: Array.isArray(a.allowed) ? a.allowed.filter((k): k is string => typeof k === 'string') : null,
    max_per_day: typeof a.max_per_day === 'number' && a.max_per_day > 0 ? Math.floor(a.max_per_day) : null,
    note: typeof a.note === 'string' ? a.note : '',
  };
}

/** 21 格全勾＝不限制，存成 null */
export function normalizeAvailability(a: Availability): Availability {
  const n = availabilityOf({ availability: a });
  if (n.allowed && new Set(n.allowed).size >= allSlots().length) n.allowed = null;
  return n;
}

export function isRestricted(s: Pick<Staff, 'availability'>): boolean {
  return availabilityOf(s).allowed !== null;
}
export function isAllowedSlot(s: Pick<Staff, 'availability'>, weekday: number, shift: Shift): boolean {
  const a = availabilityOf(s).allowed;
  return a === null || a.includes(slotKey(weekday, shift));
}
export function isAllowedOn(s: Pick<Staff, 'availability'>, date: string, shift: Shift): boolean {
  return isAllowedSlot(s, weekdayOf(date), shift);
}
/** 每日最多幾診：明確設定優先，否則兼職 1、正職 2 */
export function maxPerDayFor(s: Pick<Staff, 'availability'>, emp: EmploymentType): number {
  return availabilityOf(s).max_per_day ?? (emp === 'parttime' ? 1 : 2);
}

export function toggleSlot(a: Availability, weekday: number, shift: Shift): Availability {
  const cur = a.allowed ?? allSlots();
  const k = slotKey(weekday, shift);
  const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
  return normalizeAvailability({ ...a, allowed: next });
}
export function setSlots(a: Availability, keys: string[], on: boolean): Availability {
  const cur = new Set(a.allowed ?? allSlots());
  for (const k of keys) {
    if (on) cur.add(k);
    else cur.delete(k);
  }
  return normalizeAvailability({ ...a, allowed: [...cur] });
}

/** 摘要：「一～五 晚、六」；全部可上＝「全部時段」；都沒勾＝「無」 */
export function availabilitySummary(s: Pick<Staff, 'availability'>): string {
  const a = availabilityOf(s).allowed;
  if (a === null) return '全部時段';
  const set = new Set(a);
  const label = (wd: number): string | null => {
    const shifts = SHIFTS.filter((sh) => set.has(slotKey(wd, sh)));
    if (shifts.length === 0) return null;
    if (shifts.length === SHIFTS.length) return '';
    return shifts.map((sh) => SHIFT_SHORT[sh]).join('');
  };
  const parts: string[] = [];
  let i = 0;
  while (i < WEEKDAY_ORDER.length) {
    const l = label(WEEKDAY_ORDER[i]);
    if (l === null) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < WEEKDAY_ORDER.length && label(WEEKDAY_ORDER[j + 1]) === l) j++;
    const days = WEEKDAY_ORDER.slice(i, j + 1).map((wd) => WEEKDAY_ZH[wd]);
    const range = days.length >= 3 ? `${days[0]}～${days[days.length - 1]}` : days.join('、');
    parts.push(range + (l ? ' ' + l : ''));
    i = j + 1;
  }
  return parts.length ? parts.join('、') : '無';
}

/** 人員列表用：「一～五 晚、六 · 每日 1 診」 */
export function availabilityLine(s: Pick<Staff, 'availability'>, emp: EmploymentType): string {
  const a = availabilityOf(s);
  const parts = [availabilitySummary(s)];
  if (a.max_per_day !== null || emp === 'parttime') parts.push(`每日 ${maxPerDayFor(s, emp)} 診`);
  return parts.join(' · ');
}
