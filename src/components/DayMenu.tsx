import { useState } from 'preact/hooks';
import type { Clinic, LockValue, ScheduleData, Shift, Staff, Timetable } from '../lib/types';
import { CLINICS, CLINIC_NAME, SHIFTS, SHIFT_NAME, SHIFT_SHORT } from '../lib/types';
import { Popover } from './ui';
import { closedShifts, employmentOn, isStaffActiveOn, lockOf } from '../lib/schedule';

/** 下拉選項：值就是 LockValue（半天＝type:shift） */
const HALF: { v: LockValue; label: string }[] = SHIFTS.flatMap((sh) => [{ v: `annual:${sh}` as LockValue, label: `特休(${SHIFT_SHORT[sh]})` }]);
const HALF_LEAVE: { v: LockValue; label: string }[] = SHIFTS.map((sh) => ({ v: `leave:${sh}` as LockValue, label: `請假(${SHIFT_SHORT[sh]})` }));
import { WEEKDAY_ZH, parseDateKey, weekdayOf } from '../lib/dates';
import { sessionKey, sessionLabel } from '../lib/timetable';

interface Props {
  anchor: DOMRect;
  date: string;
  clinics: Clinic[];
  data: ScheduleData;
  staff: Staff[];
  timetable: Timetable | null;
  canEdit: (c: Clinic) => boolean;
  onClosed: (clinic: Clinic, shifts: Shift[]) => void;
  onLock: (staffId: string, lock: LockValue | null) => void;
  onNote: (clinic: Clinic, text: string) => void;
  onClear: (clinic: Clinic) => void;
  onClose: () => void;
}

export function DayMenu(p: Props) {
  const { month, day } = parseDateKey(p.date);
  const wd = weekdayOf(p.date);
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(CLINICS.map((c) => [c, p.data.notes[`${p.date}|${c}`] ?? ''])));
  const active = p.staff.filter((s) => isStaffActiveOn(s, p.date));
  const anyEdit = p.clinics.some((c) => p.canEdit(c));

  return (
    <Popover anchor={p.anchor} onClose={p.onClose} width={p.clinics.length > 1 ? 560 : 340}>
      <h4>
        {month}/{day}（{WEEKDAY_ZH[wd]}）
      </h4>
      <div class={p.clinics.length > 1 ? 'daymenu-grid' : ''}>
        {p.clinics.map((clinic) => {
          const closed = closedShifts(p.data, p.date, clinic);
          const ro = !p.canEdit(clinic);
          return (
            <div key={clinic} class="card" style={{ padding: '8px 10px', marginBottom: 6 }}>
              <h5>{CLINIC_NAME[clinic]}</h5>
              <div class="small muted" style={{ marginBottom: 6 }}>
                {SHIFTS.map((sh) => (
                  <div key={sh}>
                    {SHIFT_NAME[sh]}：{p.timetable ? sessionLabel(p.timetable.sessions[sessionKey(clinic, wd, sh)]) : '—'}
                  </div>
                ))}
              </div>
              <div class="checks" style={{ marginBottom: 6 }}>
                <span class="small muted">休診：</span>
                {SHIFTS.map((sh) => (
                  <label key={sh}>
                    <input
                      type="checkbox"
                      disabled={ro}
                      checked={closed.includes(sh)}
                      onChange={(e) => {
                        const next = e.currentTarget.checked ? [...closed, sh] : closed.filter((x) => x !== sh);
                        p.onClosed(clinic, next);
                      }}
                    />
                    {SHIFT_SHORT[sh]}
                  </label>
                ))}
                <button class="btn btn-sm" disabled={ro} onClick={() => p.onClosed(clinic, closed.length === SHIFTS.length ? [] : [...SHIFTS])}>
                  {closed.length === SHIFTS.length ? '取消整日休診' : '整日休診'}
                </button>
              </div>
              <label class="field" style={{ marginBottom: 6 }}>
                <span>備註（例：元旦休診、補班）</span>
                <input
                  disabled={ro}
                  value={notes[clinic]}
                  onInput={(e) => setNotes({ ...notes, [clinic]: e.currentTarget.value })}
                  onBlur={() => p.onNote(clinic, notes[clinic])}
                  onKeyDown={(e) => e.key === 'Enter' && p.onNote(clinic, notes[clinic])}
                />
              </label>
              <button class="btn btn-sm" disabled={ro} onClick={() => p.onClear(clinic)}>
                清除本日{CLINIC_NAME[clinic]}排班
              </button>
            </div>
          );
        })}
      </div>
      <div class="group">鎖定（休息日／特休／請假）— 整天鎖會把該員當日從班表移除；「(早/午/晚)」＝半天，只鎖那一診。特休於發布時扣餘額。</div>
      <div style={{ display: 'grid', gridTemplateColumns: p.clinics.length > 1 ? '1fr 1fr' : '1fr', gap: '2px 14px' }}>
        {active
          .slice()
          .sort((a, b) => Number(a.job_type === 'supervisor') - Number(b.job_type === 'supervisor'))
          .map((s) => {
            const lock = lockOf(p.data, p.date, s.id);
            const ro = !p.canEdit(s.home_clinic) && !anyEdit;
            const parttime = employmentOn(s, p.date) === 'parttime';
            const supervisor = s.job_type === 'supervisor';
            return (
              <div key={s.id} class="lockrow">
                <span class="swatch" style={{ background: s.color || 'transparent' }} />
                <span>
                  {s.short_name}
                  <span class="muted small">
                    {' '}
                    {CLINIC_NAME[s.home_clinic]}
                    {parttime ? '・兼職' : supervisor ? '・主管' : ''}
                  </span>
                </span>
                <select disabled={ro} value={lock ?? ''} onChange={(e) => p.onLock(s.id, (e.currentTarget.value || null) as LockValue | null)}>
                  <option value="">—</option>
                  {/* 兼職不排休息日、特休另計；主管不排休息日 */}
                  {!parttime && !supervisor && <option value="rest">休息日</option>}
                  {!parttime && <option value="annual">特休（整天）</option>}
                  {!parttime && HALF.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                  <option value="leave">請假（整天）</option>
                  {HALF_LEAVE.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                </select>
              </div>
            );
          })}
      </div>
      <div class="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
        <button class="btn btn-sm btn-primary" onClick={p.onClose}>
          完成
        </button>
      </div>
    </Popover>
  );
}
