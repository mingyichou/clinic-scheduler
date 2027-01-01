import type { Clinic, Shift, Timetable, TimetableSession } from './types';
import { CLINICS, SHIFTS } from './types';
import { nowIso } from './dates';

export function sessionKey(clinic: Clinic, weekday: number, shift: Shift): string {
  return `${clinic}|${weekday}|${shift}`;
}

function s(...docs: string[]): TimetableSession[] {
  return docs.map((d) => (d.endsWith('*') ? { doctor: d.slice(0, -1), special: true } : { doctor: d }));
}

/** 11511 版門診時間表（澤豐澤沛門診時間11511.png） */
export function defaultTimetable(): Timetable {
  const sessions: Record<string, TimetableSession[]> = {};
  const set = (c: Clinic, wd: number, sh: Shift, v: TimetableSession[]) => {
    sessions[sessionKey(c, wd, sh)] = v;
  };
  // 澤豐
  set('ZF', 1, 'AM', s('林'));
  set('ZF', 1, 'PM', s('胡'));
  set('ZF', 1, 'EV', s('蔣', '周'));
  set('ZF', 2, 'AM', s());
  set('ZF', 2, 'PM', s('蔣', '周*'));
  set('ZF', 2, 'EV', s('林'));
  set('ZF', 3, 'AM', s('周'));
  set('ZF', 3, 'PM', s('林'));
  set('ZF', 3, 'EV', s('胡', '林'));
  set('ZF', 4, 'AM', s('林'));
  set('ZF', 4, 'PM', s('林', '周'));
  set('ZF', 4, 'EV', s('蔣'));
  set('ZF', 5, 'AM', s('周*'));
  set('ZF', 5, 'PM', s('蔣'));
  set('ZF', 5, 'EV', s('林'));
  set('ZF', 6, 'AM', s('蔣'));
  set('ZF', 6, 'PM', s('周'));
  set('ZF', 6, 'EV', s());
  // 澤沛
  set('ZP', 1, 'AM', s());
  set('ZP', 1, 'PM', s('周'));
  set('ZP', 1, 'EV', s('胡'));
  set('ZP', 2, 'AM', s());
  set('ZP', 2, 'PM', s('胡'));
  set('ZP', 2, 'EV', s('周'));
  set('ZP', 3, 'AM', s());
  set('ZP', 3, 'PM', s());
  set('ZP', 3, 'EV', s());
  set('ZP', 4, 'AM', s('周'));
  set('ZP', 4, 'PM', s('胡'));
  set('ZP', 4, 'EV', s());
  set('ZP', 5, 'AM', s());
  set('ZP', 5, 'PM', s('周'));
  set('ZP', 5, 'EV', s('胡'));
  set('ZP', 6, 'AM', s('胡'));
  set('ZP', 6, 'PM', s('胡'));
  set('ZP', 6, 'EV', s());
  for (const c of CLINICS) for (const sh of SHIFTS) set(c, 0, sh, s());
  return {
    id: crypto.randomUUID(),
    effective_from: '2026-11-01',
    // 只放代號（姓）；全名由「匯入資料檔」或門診時間表頁填入（repo 公開）
    doctors: [
      { key: '周', name: '周醫師' },
      { key: '胡', name: '胡醫師' },
      { key: '林', name: '林醫師' },
      { key: '蔣', name: '蔣醫師' },
    ],
    sessions,
    note: '11511 版',
    updated_at: nowIso(),
  };
}

/** 取某日期適用的時間表（effective_from ≤ date 的最新一版） */
export function timetableFor(list: Timetable[], date: string): Timetable | null {
  const sorted = [...list].sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1));
  let pick: Timetable | null = null;
  for (const t of sorted) if (t.effective_from <= date) pick = t;
  return pick ?? sorted[0] ?? null;
}

export function sessionLabel(list: TimetableSession[] | undefined): string {
  if (!list || list.length === 0) return '—';
  return list.map((d) => d.doctor + (d.special ? '(特約)' : '')).join('/');
}

export function parseSessionText(text: string): TimetableSession[] {
  const t = text.replace(/\s/g, '');
  if (!t || t === '—' || t === '-' || t === '休') return [];
  return t
    .split(/[/、,，]/)
    .filter(Boolean)
    .map((part) => {
      const special = /特約|\*/.test(part);
      const doctor = part.replace(/\(特約\)|特約|\*/g, '');
      return special ? { doctor, special: true } : { doctor };
    });
}
