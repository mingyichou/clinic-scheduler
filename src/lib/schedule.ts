import type { Clinic, EmploymentType, Issue, LocalSchedule, LockType, LockValue, Position, ScheduleData, Shift, Staff, TaskType } from './types';
import { CLINICS, CLINIC_CHAR, CLINIC_NAME, LOCK_NAME, SHIFTS, SHIFT_NAME, SHIFT_SHORT, TASK_NAME, otherClinic } from './types';
import { LAYOUT } from './layout';
import { monthDates, nowIso, parseDateKey, weekdayOf, WEEKDAY_ZH } from './dates';
import type { AppSettings } from './settings';
import { availabilitySummary, isAllowedOn, maxPerDayFor } from './availability';

// ---------- key helpers ----------
export function cellKey(date: string, clinic: Clinic, shift: Shift, position: Position): string {
  return `${date}|${clinic}|${shift}|${position}`;
}
export function parseCellKey(k: string): { date: string; clinic: Clinic; shift: Shift; position: Position } {
  const [date, clinic, shift, position] = k.split('|');
  return { date, clinic: clinic as Clinic, shift: shift as Shift, position: position as Position };
}
export function lockKey(date: string, staffId: string): string {
  return `${date}|${staffId}`;
}
export function closedKey(date: string, clinic: Clinic): string {
  return `${date}|${clinic}`;
}

// ---------- construction ----------
export function emptyData(): ScheduleData {
  return { cells: {}, locks: {}, closed: {}, notes: {} };
}

export function applyWeeklyClosures(data: ScheduleData, yearMonth: string, settings: AppSettings): ScheduleData {
  const closed = { ...data.closed };
  for (const date of monthDates(yearMonth)) {
    const wd = weekdayOf(date);
    for (const clinic of CLINICS) {
      if (settings.weeklyClosures[clinic].includes(wd)) closed[closedKey(date, clinic)] = [...SHIFTS];
    }
  }
  return { ...data, closed };
}

export function newSchedule(yearMonth: string, name: string, settings: AppSettings): LocalSchedule {
  const now = nowIso();
  return {
    id: crypto.randomUUID(),
    year_month: yearMonth,
    name,
    data: applyWeeklyClosures(emptyData(), yearMonth, settings),
    rev: 0,
    is_published: false,
    created_at: now,
    updated_at: now,
    updated_by: null,
    dirty: true,
    base_rev: 0,
  };
}

export function cloneData(d: ScheduleData): ScheduleData {
  return structuredClone(d);
}

// ---------- queries ----------
export function closedShifts(data: ScheduleData, date: string, clinic: Clinic): Shift[] {
  return data.closed[closedKey(date, clinic)] ?? [];
}
export function isClosed(data: ScheduleData, date: string, clinic: Clinic, shift: Shift): boolean {
  return closedShifts(data, date, clinic).includes(shift);
}
export function isFullyClosed(data: ScheduleData, date: string, clinic: Clinic): boolean {
  return closedShifts(data, date, clinic).length === SHIFTS.length;
}
// ---------- 鎖定（整天／半天） ----------
/** 拆解鎖定值：shift 為 null ＝ 整天 */
export function parseLock(v: LockValue): { type: LockType; shift: Shift | null } {
  const i = v.indexOf(':');
  if (i < 0) return { type: v as LockType, shift: null };
  return { type: v.slice(0, i) as LockType, shift: v.slice(i + 1) as Shift };
}
export function makeLock(type: LockType, shift: Shift | null): LockValue {
  return shift && type !== 'rest' ? (`${type}:${shift}` as LockValue) : type;
}
export function lockTypeOf(v: LockValue): LockType {
  return parseLock(v).type;
}
/** 顯示文字：休息日／特休／特休(早)／請假(晚) */
export function lockLabel(v: LockValue): string {
  const { type, shift } = parseLock(v);
  return LOCK_NAME[type] + (shift ? `(${SHIFT_SHORT[shift]})` : '');
}
export function lockOf(data: ScheduleData, date: string, staffId: string): LockValue | null {
  return data.locks[lockKey(date, staffId)] ?? null;
}
/** 該員在某日某診是否被鎖（整天鎖或剛好鎖到該診） */
export function isLockedShift(data: ScheduleData, date: string, staffId: string, shift: Shift): boolean {
  const v = lockOf(data, date, staffId);
  if (!v) return false;
  const { shift: s } = parseLock(v);
  return s === null || s === shift;
}
export function locksOn(data: ScheduleData, date: string): { staffId: string; lock: LockValue; type: LockType; shift: Shift | null }[] {
  const out: { staffId: string; lock: LockValue; type: LockType; shift: Shift | null }[] = [];
  const prefix = date + '|';
  for (const k in data.locks) {
    if (!k.startsWith(prefix)) continue;
    const lock = data.locks[k];
    out.push({ staffId: k.slice(prefix.length), lock, ...parseLock(lock) });
  }
  return out;
}

export interface Assignment {
  date: string;
  clinic: Clinic;
  shift: Shift;
  position: Position;
  staffId: string;
}

/** 依日期索引所有指派，供渲染與檢核 */
export function buildIndex(data: ScheduleData): {
  byDate: Map<string, Assignment[]>;
  byStaff: Map<string, Assignment[]>;
} {
  const byDate = new Map<string, Assignment[]>();
  const byStaff = new Map<string, Assignment[]>();
  for (const k in data.cells) {
    const ids = data.cells[k];
    if (!ids || ids.length === 0) continue;
    const { date, clinic, shift, position } = parseCellKey(k);
    for (const staffId of ids) {
      const a: Assignment = { date, clinic, shift, position, staffId };
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date)!.push(a);
      if (!byStaff.has(staffId)) byStaff.set(staffId, []);
      byStaff.get(staffId)!.push(a);
    }
  }
  return { byDate, byStaff };
}

// ---------- mutations (return new objects) ----------
export function withCell(data: ScheduleData, key: string, staffIds: string[]): ScheduleData {
  const cells = { ...data.cells };
  const ids = Array.from(new Set(staffIds)).slice(0, 2);
  if (ids.length) cells[key] = ids;
  else delete cells[key];
  return { ...data, cells };
}

/** 設定鎖定；整天鎖會把該員當日所有指派清掉，半天鎖只清該診 */
export function withLock(data: ScheduleData, date: string, staffId: string, lock: LockValue | null): ScheduleData {
  const locks = { ...data.locks };
  const lk = lockKey(date, staffId);
  if (lock) locks[lk] = lock;
  else delete locks[lk];
  let cells = data.cells;
  if (lock) {
    const { shift } = parseLock(lock);
    cells = { ...cells };
    const prefix = date + '|';
    for (const k in cells) {
      if (!k.startsWith(prefix)) continue;
      if (shift && parseCellKey(k).shift !== shift) continue;
      if (cells[k].includes(staffId)) {
        const rest = cells[k].filter((id) => id !== staffId);
        if (rest.length) cells[k] = rest;
        else delete cells[k];
      }
    }
  }
  return { ...data, locks, cells };
}

/** 設定休診診別；休診的診別會清掉該院該診所有指派 */
export function withClosed(data: ScheduleData, date: string, clinic: Clinic, shifts: Shift[]): ScheduleData {
  const closed = { ...data.closed };
  const ck = closedKey(date, clinic);
  const ordered = SHIFTS.filter((s) => shifts.includes(s));
  if (ordered.length) closed[ck] = ordered;
  else delete closed[ck];
  const cells = { ...data.cells };
  const tasks = { ...(data.tasks ?? {}) };
  for (const s of ordered) {
    for (const col of LAYOUT[clinic][s]) {
      delete cells[cellKey(date, clinic, s, col.position)];
      delete tasks[cellKey(date, clinic, s, col.position)];
    }
  }
  return { ...data, closed, cells, tasks };
}

/** 設定任務診類型（只用在行政格） */
export function withTask(data: ScheduleData, key: string, task: TaskType | null): ScheduleData {
  const tasks = { ...(data.tasks ?? {}) };
  if (task) tasks[key] = task;
  else delete tasks[key];
  return { ...data, tasks };
}
export function taskOf(data: ScheduleData, key: string): TaskType | null {
  return data.tasks?.[key] ?? null;
}

export function withNote(data: ScheduleData, date: string, clinic: Clinic, note: string): ScheduleData {
  const notes = { ...data.notes };
  const k = closedKey(date, clinic);
  if (note.trim()) notes[k] = note.trim();
  else delete notes[k];
  return { ...data, notes };
}

/** 清除某日某院所有指派（不動鎖定與休診） */
export function clearDay(data: ScheduleData, date: string, clinic: Clinic): ScheduleData {
  const cells = { ...data.cells };
  const tasks = { ...(data.tasks ?? {}) };
  const prefix = `${date}|${clinic}|`;
  for (const k in cells) if (k.startsWith(prefix)) delete cells[k];
  for (const k in tasks) if (k.startsWith(prefix)) delete tasks[k];
  return { ...data, cells, tasks };
}

// ---------- staff helpers ----------
export function employmentOn(staff: Staff, date: string): EmploymentType {
  let t: EmploymentType = 'fulltime';
  const list = [...(staff.employment ?? [])].sort((a, b) => (a.from < b.from ? -1 : 1));
  for (const p of list) if (p.from <= date) t = p.type;
  if (list.length === 0 && staff.parttime_ideal_sessions) t = 'parttime';
  return t;
}
export function isStaffActiveOn(staff: Staff, date: string): boolean {
  if (!staff.is_active) return false;
  if (staff.hire_date && staff.hire_date > date) return false;
  if (staff.leave_date && staff.leave_date < date) return false;
  return true;
}
export function isTrainingOn(staff: Staff, date: string): boolean {
  if (!staff.training_from) return false;
  if (staff.training_from > date) return false;
  if (staff.training_to && staff.training_to < date) return false;
  return true;
}

// ---------- auto notes ----------
export interface NoteParts {
  leave: string[]; // 特休/請假/跨院
  twoEnds: string[]; // 兩頭班 單字
}

export function autoNote(
  data: ScheduleData,
  byDate: Map<string, Assignment[]>,
  date: string,
  clinic: Clinic,
  staffById: Map<string, Staff>,
): NoteParts {
  const leave: string[] = [];
  const twoEnds: string[] = [];
  const other = otherClinic(clinic);
  for (const { staffId, lock, type } of locksOn(data, date)) {
    const s = staffById.get(staffId);
    if (!s || s.home_clinic !== clinic) continue;
    if (type === 'annual' || type === 'leave') leave.push(`${s.short_name}${lockLabel(lock)}`);
  }
  const todays = byDate.get(date) ?? [];
  const perStaff = new Map<string, Assignment[]>();
  for (const a of todays) {
    if (!perStaff.has(a.staffId)) perStaff.set(a.staffId, []);
    perStaff.get(a.staffId)!.push(a);
  }
  for (const [staffId, list] of perStaff) {
    const s = staffById.get(staffId);
    if (!s) continue;
    const here = list.filter((a) => a.clinic === clinic);
    const there = list.filter((a) => a.clinic === other);
    if (here.some((a) => a.shift === 'AM') && here.some((a) => a.shift === 'EV')) twoEnds.push(s.short_name.slice(0, 1));
    if (s.home_clinic === clinic && here.length === 0 && there.length > 0) leave.push(`${s.short_name}${CLINIC_CHAR[other]}`);
  }
  return { leave, twoEnds };
}

export function noteText(parts: NoteParts, manual?: string): string {
  const segs: string[] = [];
  if (parts.leave.length) segs.push(parts.leave.join('、'));
  if (parts.twoEnds.length) segs.push(parts.twoEnds.join('、'));
  if (manual) segs.push(manual);
  return segs.join(' ');
}

// ---------- stats ----------
export interface PersonStats {
  sessions: number;
  am: number;
  pm: number;
  ev: number;
  twoEnds: number;
  saturdays: number;
  crossDays: number;
  restDays: number;
  /** 特休（天數，半天＝0.5） */
  annual: number;
  /** 請假（天數，半天＝0.5） */
  leave: number;
  workDays: number;
  homeSessions: number;
  awaySessions: number;
}

export function personStats(data: ScheduleData, dates: string[], staffById: Map<string, Staff>): Map<string, PersonStats> {
  const { byStaff } = buildIndex(data);
  const out = new Map<string, PersonStats>();
  const blank = (): PersonStats => ({
    sessions: 0,
    am: 0,
    pm: 0,
    ev: 0,
    twoEnds: 0,
    saturdays: 0,
    crossDays: 0,
    restDays: 0,
    annual: 0,
    leave: 0,
    workDays: 0,
    homeSessions: 0,
    awaySessions: 0,
  });
  for (const id of staffById.keys()) out.set(id, blank());
  for (const [staffId, list] of byStaff) {
    const s = staffById.get(staffId);
    const st = out.get(staffId) ?? blank();
    out.set(staffId, st);
    const byDay = new Map<string, Assignment[]>();
    for (const a of list) {
      if (!byDay.has(a.date)) byDay.set(a.date, []);
      byDay.get(a.date)!.push(a);
    }
    for (const [date, das] of byDay) {
      const shifts = new Set(das.map((a) => `${a.clinic}|${a.shift}`));
      const shiftOnly = new Set(das.map((a) => a.shift));
      st.sessions += shiftOnly.size;
      st.workDays += 1;
      if (shiftOnly.has('AM')) st.am++;
      if (shiftOnly.has('PM')) st.pm++;
      if (shiftOnly.has('EV')) st.ev++;
      if (shiftOnly.has('AM') && shiftOnly.has('EV')) st.twoEnds++;
      if (weekdayOf(date) === 6) st.saturdays++;
      if (s) {
        const home = das.filter((a) => a.clinic === s.home_clinic).length;
        const away = das.filter((a) => a.clinic !== s.home_clinic).length;
        if (home === 0 && away > 0) st.crossDays++;
        st.homeSessions += new Set(das.filter((a) => a.clinic === s.home_clinic).map((a) => a.shift)).size;
        st.awaySessions += new Set(das.filter((a) => a.clinic !== s.home_clinic).map((a) => a.shift)).size;
      }
      void shifts;
    }
  }
  for (const k in data.locks) {
    const [, staffId] = k.split('|');
    const st = out.get(staffId);
    if (!st) continue;
    const { type, shift } = parseLock(data.locks[k]);
    const amount = shift ? 0.5 : 1;
    if (type === 'rest') st.restDays++;
    else if (type === 'annual') st.annual += amount;
    else st.leave += amount;
  }
  void dates;
  return out;
}

// ---------- validation ----------
function weekIndexOf(date: string): number {
  // 以週一為一週開始；回傳該月內的週序（用日期推算：同一週的週一）
  const { year, month, day } = parseDateKey(date);
  const d = new Date(year, month - 1, day);
  const wd = (d.getDay() + 6) % 7; // 0=Mon
  const monday = new Date(year, month - 1, day - wd);
  return monday.getTime();
}

export function validate(data: ScheduleData, yearMonth: string, staffById: Map<string, Staff>, settings: AppSettings): Issue[] {
  const issues: Issue[] = [];
  const dates = monthDates(yearMonth);
  const { byDate, byStaff } = buildIndex(data);
  const fmt = (date: string) => {
    const { month, day } = parseDateKey(date);
    return `${month}/${day}(${WEEKDAY_ZH[weekdayOf(date)]})`;
  };

  // 每格人數、鎖定日、休診
  for (const k in data.cells) {
    const ids = data.cells[k];
    const { date, clinic, shift } = parseCellKey(k);
    if (ids.length > 2) issues.push({ severity: 'error', date, clinic, shift, message: `${fmt(date)} ${CLINIC_NAME[clinic]}${SHIFT_NAME[shift]} 同一格超過 2 人` });
    if (isClosed(data, date, clinic, shift)) issues.push({ severity: 'error', date, clinic, shift, message: `${fmt(date)} ${CLINIC_NAME[clinic]}${SHIFT_NAME[shift]} 休診卻有排班` });
    for (const id of ids) {
      const s = staffById.get(id);
      const name = s?.short_name ?? '?';
      const lock = lockOf(data, date, id);
      if (lock && isLockedShift(data, date, id, shift)) issues.push({ severity: 'error', date, clinic, shift, staffId: id, message: `${fmt(date)} ${name} 為${lockLabel(lock)}卻有排班` });
      if (s && !isStaffActiveOn(s, date)) issues.push({ severity: 'warn', date, clinic, shift, staffId: id, message: `${fmt(date)} ${name} 尚未到職或已離職` });
      if (s && s.home_clinic !== clinic && !s.can_cross_clinic) issues.push({ severity: 'warn', date, clinic, shift, staffId: id, message: `${fmt(date)} ${name} 不可跨院卻排在${CLINIC_NAME[clinic]}` });
      if (s && s.job_type === 'supervisor') issues.push({ severity: 'info', date, clinic, shift, staffId: id, message: `${fmt(date)} 主管 ${name} 排入 ${CLINIC_NAME[clinic]}${SHIFT_NAME[shift]}` });
    }
  }

  // 任務診格有標記但沒人
  for (const k in data.tasks ?? {}) {
    if ((data.cells[k] ?? []).length === 0) {
      const { date, clinic, shift } = parseCellKey(k);
      if (!isClosed(data, date, clinic, shift)) issues.push({ severity: 'warn', date, clinic, shift, message: `${fmt(date)} ${CLINIC_NAME[clinic]}${SHIFT_NAME[shift]} ${TASK_NAME[data.tasks![k]]} 尚未指派人員` });
    }
  }

  // 同一人同診重複、每日班數、跨院整天
  for (const [date, list] of byDate) {
    const perStaff = new Map<string, Assignment[]>();
    for (const a of list) {
      if (!perStaff.has(a.staffId)) perStaff.set(a.staffId, []);
      perStaff.get(a.staffId)!.push(a);
    }
    for (const [id, das] of perStaff) {
      const s = staffById.get(id);
      const name = s?.short_name ?? '?';
      const byShift = new Map<Shift, Assignment[]>();
      for (const a of das) {
        if (!byShift.has(a.shift)) byShift.set(a.shift, []);
        byShift.get(a.shift)!.push(a);
      }
      for (const [shift, sa] of byShift) {
        if (sa.length > 1) issues.push({ severity: 'error', date, shift, staffId: id, message: `${fmt(date)} ${name} ${SHIFT_NAME[shift]} 同時排在 ${sa.map((a) => CLINIC_NAME[a.clinic]).join('、')} ${sa.length} 處` });
      }
      const clinics = new Set(das.map((a) => a.clinic));
      if (clinics.size > 1) issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} ${name} 同日兩院都有班（跨院支援應整天在同一院）` });
      if (s) {
        const emp = employmentOn(s, date);
        const n = byShift.size;
        const maxN = maxPerDayFor(s, emp);
        // 半天特休／請假：當日只剩 1 班
        const half = lockOf(data, date, id) ? parseLock(lockOf(data, date, id)!).shift !== null : false;
        const expected = half ? 1 : Math.min(2, maxN);
        if (emp === 'parttime' && n > maxN) issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} 兼職 ${name} 當日 ${n} 班（每日最多 ${maxN} 班）` });
        if (emp === 'fulltime' && s.job_type !== 'supervisor' && n !== expected) issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} 正職 ${name} 當日 ${n} 班（應 ${expected} 班${half ? '，因半天' + lockLabel(lockOf(data, date, id)!) : ''}）` });
        // 可上時段（常規限制）：排到時段外只警示，臨時支援仍可排
        for (const shift of byShift.keys()) {
          if (!isAllowedOn(s, date, shift)) issues.push({ severity: 'warn', date, shift, staffId: id, message: `${fmt(date)} ${name} ${SHIFT_NAME[shift]} 不在可上時段（限：${availabilitySummary(s)}）` });
        }
      }
    }
  }

  // 正職：工作日未排班、每週休息日、週一/週六上限
  for (const [id, s] of staffById) {
    if (!s.auto_schedule || s.job_type === 'supervisor') continue;
    const list = byStaff.get(id) ?? [];
    const workedDates = new Set(list.map((a) => a.date));
    const restByWeek = new Map<number, string[]>();
    const restByWeekday = new Map<number, number>();
    for (const date of dates) {
      if (!isStaffActiveOn(s, date)) continue;
      const emp = employmentOn(s, date);
      const lock = lockOf(data, date, id);
      const wd = weekdayOf(date);
      if (lock && lockTypeOf(lock) === 'annual') {
        const { shift: ls } = parseLock(lock);
        const closedHere = ls ? isClosed(data, date, s.home_clinic, ls) : isFullyClosed(data, date, s.home_clinic);
        if (closedHere) issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} ${s.short_name} ${lockLabel(lock)}落在休診時段，不會扣特休` });
        if (emp === 'parttime') issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} 兼職 ${s.short_name} 設了特休（兼職特休另計，不入特休帳）` });
      }
      if (lock === 'rest') {
        const wk = weekIndexOf(date);
        if (!restByWeek.has(wk)) restByWeek.set(wk, []);
        restByWeek.get(wk)!.push(date);
        restByWeekday.set(wd, (restByWeekday.get(wd) ?? 0) + 1);
        const rule = settings.restDay[s.home_clinic];
        if (!rule.allowedWeekdays.includes(wd)) issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} ${s.short_name} 休息日落在${CLINIC_NAME[s.home_clinic]}不允許的星期${WEEKDAY_ZH[wd]}` });
      }
      // 只在該院當天已經有人排班時才提醒（空白班表不洗版）
      const dayHasWork = (byDate.get(date) ?? []).some((a) => a.clinic === s.home_clinic);
      if (emp === 'fulltime' && !lock && !workedDates.has(date) && !isFullyClosed(data, date, s.home_clinic) && dayHasWork) {
        issues.push({ severity: 'warn', date, staffId: id, message: `${fmt(date)} 正職 ${s.short_name} 未排班也未設休息日/特休` });
      }
    }
    const firstEmp = employmentOn(s, dates[0]);
    if (firstEmp === 'fulltime') {
      // 完整落在本月的週（週一到週六都在本月）才檢查
      const weeks = new Map<number, string[]>();
      for (const date of dates) {
        if (weekdayOf(date) === 0) continue;
        const wk = weekIndexOf(date);
        if (!weeks.has(wk)) weeks.set(wk, []);
        weeks.get(wk)!.push(date);
      }
      let wi = 0;
      for (const [wk, wdates] of weeks) {
        wi++;
        if (wdates.length < 6) continue;
        if (!wdates.every((d) => isStaffActiveOn(s, d))) continue;
        const rests = restByWeek.get(wk) ?? [];
        if (rests.length === 0) issues.push({ severity: 'warn', date: wdates[0], staffId: id, message: `${s.short_name} 第 ${wi} 週（${fmt(wdates[0])}起）沒有休息日` });
        if (rests.length > 1) issues.push({ severity: 'warn', date: rests[1], staffId: id, message: `${s.short_name} 第 ${wi} 週有 ${rests.length} 個休息日` });
      }
      const limits = settings.restDay[s.home_clinic].monthlyLimits;
      for (const wdStr in limits) {
        const wd = Number(wdStr);
        const n = restByWeekday.get(wd) ?? 0;
        if (n > limits[wdStr]) issues.push({ severity: 'warn', staffId: id, message: `${s.short_name} 本月星期${WEEKDAY_ZH[wd]}休息 ${n} 次（上限 ${limits[wdStr]}）` });
      }
    } else {
      const ideal = s.parttime_ideal_sessions ?? 0;
      if (ideal > 0) {
        const n = new Set(list.map((a) => `${a.date}|${a.shift}`)).size;
        if (n < ideal - settings.parttimeFlex || n > ideal + settings.parttimeFlex)
          issues.push({ severity: 'warn', staffId: id, message: `兼職 ${s.short_name} 本月 ${n} 診，超出理想 ${ideal}±${settings.parttimeFlex}` });
      }
    }
  }

  const order = { error: 0, warn: 1, info: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity] || (a.date ?? '').localeCompare(b.date ?? ''));
  return issues;
}

/** 每診人數（給編輯器顯示用） */
export function shiftHeadcount(byDate: Map<string, Assignment[]>, date: string, clinic: Clinic, shift: Shift): number {
  const list = byDate.get(date) ?? [];
  return new Set(list.filter((a) => a.clinic === clinic && a.shift === shift).map((a) => a.staffId)).size;
}
