// 任務診預設套用（§3.3.1）：依設定規則把行政診/電話關懷/盤點排進「行政」格
import type { Clinic, ScheduleData, Shift, Staff, Timetable } from './types';
import { CLINICS, CLINIC_NAME, SHIFTS, SHIFT_NAME, TASK_NAME } from './types';
import type { AppSettings, TaskRule } from './settings';
import { monthDates, parseDateKey, weekdayOf, WEEKDAY_ZH } from './dates';
import { buildIndex, cellKey, isClosed, isLockedShift, isStaffActiveOn, type Assignment } from './schedule';
import { sessionKey } from './timetable';

export interface ApplyResult {
  data: ScheduleData;
  log: string[];
  placed: number;
}

interface Slot {
  date: string;
  shift: Shift;
  week: number; // 1-based，以週一為週首
  rank: number; // 偏好序（越小越好）
}

/** 月內週序：含 1 號的那一週為第 1 週，週一起算 */
export function weekOfMonth(date: string): number {
  const { year, month, day } = parseDateKey(date);
  const first = new Date(year, month - 1, 1);
  const offset = (first.getDay() + 6) % 7; // 1 號是週幾（0=一）
  return Math.floor((day - 1 + offset) / 7) + 1;
}

function fmt(date: string): string {
  const { month, day } = parseDateKey(date);
  return `${month}/${day}(${WEEKDAY_ZH[weekdayOf(date)]})`;
}

export function applyTaskDefaults(
  input: ScheduleData,
  yearMonth: string,
  staff: Staff[],
  settings: AppSettings,
  timetable: Timetable | null,
  opts: { overwrite: boolean; clinics?: Clinic[] },
): ApplyResult {
  let data: ScheduleData = { ...input, cells: { ...input.cells }, tasks: { ...(input.tasks ?? {}) } };
  const log: string[] = [];
  let placed = 0;
  const dates = monthDates(yearMonth);
  const byShort = new Map<string, Staff>();
  for (const s of staff) byShort.set(s.short_name, s);
  const { year, month } = parseDateKey(dates[0]);
  const monthParity = (year * 12 + month) % 2;

  const index = () => buildIndex(data);
  let idx = index();

  const busy = (staffId: string, date: string, shift: Shift): boolean => {
    const list = idx.byDate.get(date) ?? [];
    return list.some((a: Assignment) => a.staffId === staffId && a.shift === shift);
  };
  const awayToday = (s: Staff, date: string, clinic: Clinic): boolean => {
    const list = idx.byDate.get(date) ?? [];
    return list.some((a: Assignment) => a.staffId === s.id && a.clinic !== clinic);
  };
  const shiftsToday = (staffId: string, date: string): number => new Set((idx.byDate.get(date) ?? []).filter((a) => a.staffId === staffId).map((a) => a.shift)).size;

  for (const clinic of opts.clinics ?? CLINICS) {
    for (const rule of settings.taskRules[clinic] ?? []) {
      if (!rule.enabled) continue;
      const people = rule.assignees.map((n) => byShort.get(n)).filter((s): s is Staff => Boolean(s));
      if (people.length === 0) {
        log.push(`${CLINIC_NAME[clinic]} ${TASK_NAME[rule.task]}：找不到人員 ${rule.assignees.join('、')}，略過`);
        continue;
      }

      // 候選時段
      const slots: Slot[] = [];
      for (const date of dates) {
        const wd = weekdayOf(date);
        for (const shift of SHIFTS) {
          if (isClosed(data, date, clinic, shift)) continue;
          let ok = true;
          if (rule.zhou) {
            const sess = timetable?.sessions[sessionKey(clinic, wd, shift)] ?? [];
            const zhou = sess.find((d) => d.doctor === '周');
            ok = Boolean(zhou) && (rule.zhou === 'any' || Boolean(zhou!.special));
          }
          const prefIdx = rule.prefer.findIndex((p) => p.weekday === wd && p.shift === shift);
          if (!rule.zhou && prefIdx < 0) continue;
          if (!ok) continue;
          slots.push({ date, shift, week: weekOfMonth(date), rank: prefIdx < 0 ? 99 : prefIdx });
        }
      }
      if (slots.length === 0) {
        log.push(`${CLINIC_NAME[clinic]} ${TASK_NAME[rule.task]}：本月沒有符合的時段`);
        continue;
      }
      const weeks = Array.from(new Set(slots.map((s) => s.week))).sort((a, b) => a - b);
      let targetWeeks: number[];
      switch (rule.frequency) {
        case 'weekly':
        case 'per_session':
          targetWeeks = weeks;
          break;
        case 'biweekly': {
          // 隔週：取偶數週（2、4）；若只有 ≤3 週則取 1、3
          const even = weeks.filter((w) => w % 2 === 0);
          targetWeeks = even.length >= 2 ? even : weeks.filter((w) => w % 2 === 1);
          break;
        }
        case 'monthly':
          targetWeeks = [weeks[Math.min(weeks.length - 1, 2)]];
          break;
      }

      let occurrence = 0;
      for (const week of targetWeeks) {
        const candidates = slots.filter((s) => s.week === week).sort((a, b) => a.rank - b.rank || a.date.localeCompare(b.date) || SHIFTS.indexOf(a.shift) - SHIFTS.indexOf(b.shift));
        const wanted = rule.frequency === 'per_session' ? candidates : candidates.slice(0, 1).concat(candidates.slice(1));
        let doneThisWeek = 0;
        for (const slot of wanted) {
          if (rule.frequency !== 'per_session' && doneThisWeek >= 1) break;
          // 負責人：週分段 > 輪流
          let person: Staff | undefined;
          if (rule.weekSplit) {
            const name = week <= rule.weekSplit.firstWeeks ? rule.weekSplit.first : rule.weekSplit.rest;
            person = byShort.get(name) ?? people[0];
          } else {
            person = people[(occurrence + monthParity) % people.length];
          }
          if (!person) continue;
          const key = cellKey(slot.date, clinic, slot.shift, 'admin');
          const existing = data.cells[key] ?? [];
          if (existing.length && !opts.overwrite) {
            if (rule.frequency !== 'per_session') log.push(`${CLINIC_NAME[clinic]} ${TASK_NAME[rule.task]} ${fmt(slot.date)}${SHIFT_NAME[slot.shift]}：行政格已有人，略過`);
            continue;
          }
          // 可用性：在職、未鎖定、同診未排、當天不在他院、正職當天未滿 2 班
          const reasons: string[] = [];
          if (!isStaffActiveOn(person, slot.date)) reasons.push('不在職');
          if (isLockedShift(data, slot.date, person.id, slot.shift)) reasons.push('休假');
          if (busy(person.id, slot.date, slot.shift)) reasons.push('同診已有班');
          if (awayToday(person, slot.date, clinic)) reasons.push('當天在他院');
          if (!existing.includes(person.id) && shiftsToday(person.id, slot.date) >= 2) reasons.push('當天已 2 班');
          if (reasons.length) {
            // 換人試試（輪流名單）
            const alt = people.find((p) => p.id !== person!.id && isStaffActiveOn(p, slot.date) && !isLockedShift(data, slot.date, p.id, slot.shift) && !busy(p.id, slot.date, slot.shift) && !awayToday(p, slot.date, clinic) && shiftsToday(p.id, slot.date) < 2);
            if (alt) {
              log.push(`${CLINIC_NAME[clinic]} ${TASK_NAME[rule.task]} ${fmt(slot.date)}${SHIFT_NAME[slot.shift]}：${person.short_name}${reasons.join('/')}，改排 ${alt.short_name}`);
              person = alt;
            } else {
              if (rule.frequency !== 'per_session') continue; // 試下一個候選時段
              log.push(`${CLINIC_NAME[clinic]} ${TASK_NAME[rule.task]} ${fmt(slot.date)}${SHIFT_NAME[slot.shift]}：${person.short_name}${reasons.join('/')}，留空待指派`);
              data.tasks![key] = rule.task;
              continue;
            }
          }
          data.cells[key] = [person.id];
          data.tasks![key] = rule.task;
          idx = index();
          placed++;
          doneThisWeek++;
          occurrence++;
        }
        if (rule.frequency !== 'per_session' && doneThisWeek === 0) {
          log.push(`${CLINIC_NAME[clinic]} ${TASK_NAME[rule.task]}：第 ${week} 週找不到可排的時段/人`);
        }
      }
    }
  }
  return { data, log, placed };
}

/** 清掉所有由任務診標記的行政格（人員與標記一起清） */
export function clearAllTasks(input: ScheduleData): ScheduleData {
  const cells = { ...input.cells };
  for (const k in input.tasks ?? {}) delete cells[k];
  return { ...input, cells, tasks: {} };
}

export const SHIFT_BY_CHAR: Record<string, Shift> = { 早: 'AM', 午: 'PM', 晚: 'EV' };

/** "二午, 五早" → prefer 陣列 */
export function parsePrefer(text: string): { weekday: number; shift: Shift }[] {
  const out: { weekday: number; shift: Shift }[] = [];
  for (const part of text.split(/[,，、\s]+/).filter(Boolean)) {
    const wd = WEEKDAY_ZH.indexOf(part[0]);
    const sh = SHIFT_BY_CHAR[part[1]];
    if (wd >= 0 && sh) out.push({ weekday: wd, shift: sh });
  }
  return out;
}
export function formatPrefer(list: { weekday: number; shift: Shift }[]): string {
  return list.map((p) => WEEKDAY_ZH[p.weekday] + { AM: '早', PM: '午', EV: '晚' }[p.shift]).join('、');
}
