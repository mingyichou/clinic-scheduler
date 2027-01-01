export const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

export function pad2(n: number): string {
  return n < 10 ? '0' + n : '' + n;
}
export function toRoc(year: number): number {
  return year - 1911;
}
export function fromRoc(roc: number): number {
  return roc + 1911;
}
export function monthKey(y: number, m: number): string {
  return `${y}-${pad2(m)}`;
}
export function parseMonthKey(k: string): { year: number; month: number } {
  const [y, m] = k.split('-').map(Number);
  return { year: y, month: m };
}
export function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate();
}
export function dateKey(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}
export function parseDateKey(k: string): { year: number; month: number; day: number } {
  const [y, m, d] = k.split('-').map(Number);
  return { year: y, month: m, day: d };
}
export function weekdayOf(k: string): number {
  const { year, month, day } = parseDateKey(k);
  return new Date(year, month - 1, day).getDay();
}
export function monthDates(k: string): string[] {
  const { year, month } = parseMonthKey(k);
  const n = daysInMonth(year, month);
  const out: string[] = [];
  for (let d = 1; d <= n; d++) out.push(dateKey(year, month, d));
  return out;
}
export function rocMonthLabel(k: string): string {
  const { year, month } = parseMonthKey(k);
  return `${toRoc(year)}年${month}月`;
}
export function rocDateLabel(k: string): string {
  const { year, month, day } = parseDateKey(k);
  return `${toRoc(year)}/${month}/${day}`;
}
export function todayKey(): string {
  const d = new Date();
  return dateKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
export function currentMonthKey(offset = 0): string {
  const d = new Date();
  return addMonths(monthKey(d.getFullYear(), d.getMonth() + 1), offset);
}
export function addMonths(k: string, n: number): string {
  const { year, month } = parseMonthKey(k);
  const d = new Date(year, month - 1 + n, 1);
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}
export function nowStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
export function nowIso(): string {
  return new Date().toISOString();
}
export function cmpDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
/** 週年制特休：到職日起算，依勞基法 §38 */
export function annualLeaveDays(hireDate: string, onDate: string): number {
  const h = parseDateKey(hireDate);
  const o = parseDateKey(onDate);
  let years = o.year - h.year;
  const beforeAnniv = o.month < h.month || (o.month === h.month && o.day < h.day);
  if (beforeAnniv) years -= 1;
  if (years < 0) return 0;
  if (years === 0) {
    // 滿 6 個月未滿 1 年 → 3 日
    const months = (o.year - h.year) * 12 + (o.month - h.month) - (o.day < h.day ? 1 : 0);
    return months >= 6 ? 3 : 0;
  }
  if (years === 1) return 7;
  if (years === 2) return 10;
  if (years < 5) return 14;
  if (years < 10) return 15;
  return Math.min(30, 15 + (years - 9));
}
