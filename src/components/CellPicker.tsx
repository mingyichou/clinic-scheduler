import type { Clinic, Position, ScheduleData, Shift, Staff, TaskType, Timetable } from '../lib/types';
import { CLINIC_NAME, SHIFT_NAME, POSITION_NAME, TASK_TYPES, TASK_NAME, TASK_SHORT, TASK_COLOR } from '../lib/types';
import { Popover } from './ui';
import { employmentOn, isLockedShift, isStaffActiveOn, isTrainingOn, lockLabel, lockOf, type Assignment } from '../lib/schedule';
import { WEEKDAY_ZH, parseDateKey, weekdayOf } from '../lib/dates';
import { sessionKey, sessionLabel } from '../lib/timetable';
import { availabilitySummary, isAllowedOn, maxPerDayFor } from '../lib/availability';

interface Props {
  anchor: DOMRect;
  date: string;
  clinic: Clinic;
  shift: Shift;
  position: Position;
  label: string;
  current: string[];
  data: ScheduleData;
  byDate: Map<string, Assignment[]>;
  staff: Staff[];
  timetable: Timetable | null;
  task: TaskType | null;
  onTask: (t: TaskType | null) => void;
  onChange: (ids: string[]) => void;
  onClose: () => void;
}

export function CellPicker(p: Props) {
  const { month, day } = parseDateKey(p.date);
  const wd = weekdayOf(p.date);
  const todays = p.byDate.get(p.date) ?? [];
  const sameShift = todays.filter((a) => a.shift === p.shift);
  const doctors = p.timetable ? sessionLabel(p.timetable.sessions[sessionKey(p.clinic, wd, p.shift)]) : '';
  const headcount = new Set(sameShift.filter((a) => a.clinic === p.clinic).map((a) => a.staffId)).size;

  const active = p.staff.filter((s) => isStaffActiveOn(s, p.date));
  // 可上時段外的人仍可選（臨時支援），但排到該組最後並標「時段外」
  const offHours = (s: Staff) => !isAllowedOn(s, p.date, p.shift);
  const byAvail = (items: Staff[]) => [...items.filter((s) => !offHours(s)), ...items.filter(offHours)];
  const groups: { title: string; items: Staff[] }[] = [
    { title: `${CLINIC_NAME[p.clinic]}人員`, items: active.filter((s) => s.home_clinic === p.clinic && s.auto_schedule && s.job_type !== 'supervisor') },
    { title: '可跨院支援', items: active.filter((s) => s.home_clinic !== p.clinic && s.can_cross_clinic && s.auto_schedule && s.job_type !== 'supervisor') },
    { title: '主管／不自動排班', items: active.filter((s) => s.job_type === 'supervisor' || !s.auto_schedule) },
    { title: '其他（不可跨院）', items: active.filter((s) => s.home_clinic !== p.clinic && !s.can_cross_clinic && s.auto_schedule && s.job_type !== 'supervisor') },
  ].map((g) => ({ ...g, items: byAvail(g.items) }));
  const full = p.current.length >= 2;

  const toggle = (id: string) => {
    if (p.current.includes(id)) p.onChange(p.current.filter((x) => x !== id));
    else if (!full) p.onChange([...p.current, id]);
  };

  return (
    <Popover anchor={p.anchor} onClose={p.onClose} width={320}>
      <h4>
        {month}/{day}({WEEKDAY_ZH[wd]}) {CLINIC_NAME[p.clinic]} {SHIFT_NAME[p.shift]} · {p.label}
        <div class="muted small" style={{ fontWeight: 400 }}>
          醫師：{doctors || '—'} · 本診已排 {headcount} 人 · 每格最多 2 人
        </div>
      </h4>
      {p.position === 'admin' && (
        <div style={{ margin: '0 4px 8px' }}>
          <div class="group" style={{ padding: 0 }}>任務診類型（額外人力，不計看診需求）</div>
          <div class="row" style={{ gap: 4 }}>
            <button class={`btn btn-sm ${!p.task ? 'btn-primary' : ''}`} onClick={() => p.onTask(null)}>
              無
            </button>
            {TASK_TYPES.map((t) => (
              <button key={t} class="btn btn-sm" title={TASK_NAME[t]} style={{ background: TASK_COLOR[t], outline: p.task === t ? '2px solid var(--brand)' : undefined, fontWeight: p.task === t ? 700 : 400 }} onClick={() => p.onTask(t)}>
                {TASK_SHORT[t]}
              </button>
            ))}
          </div>
        </div>
      )}
      {groups.map((g) =>
        g.items.length === 0 ? null : (
          <div key={g.title}>
            <div class="group">{g.title}</div>
            {g.items.map((s) => {
              const lock = lockOf(p.data, p.date, s.id);
              const lockedHere = isLockedShift(p.data, p.date, s.id, p.shift);
              const selected = p.current.includes(s.id);
              const elsewhere = sameShift.filter((a) => a.staffId === s.id && !(a.clinic === p.clinic && a.position === p.position));
              const disabled = lockedHere || (!selected && full);
              const emp = employmentOn(s, p.date);
              const off = offHours(s);
              // 今日已上幾診（不含本診）；達每日上限就提示
              const todayShifts = new Set(todays.filter((a) => a.staffId === s.id).map((a) => a.shift));
              const maxN = maxPerDayFor(s, emp);
              const tags: string[] = [];
              if (lock) tags.push(lockLabel(lock) + (lockedHere ? '' : '・本診可排'));
              if (off) tags.push('時段外');
              if (!todayShifts.has(p.shift) && todayShifts.size >= maxN) tags.push(`今日已 ${todayShifts.size} 診`);
              if (emp === 'parttime') tags.push('兼職');
              if (isTrainingOn(s, p.date)) tags.push('訓練中');
              if (elsewhere.length) tags.push(`已在${elsewhere.map((a) => (a.clinic === p.clinic ? '' : CLINIC_NAME[a.clinic]) + POSITION_NAME[a.position]).join('、')}`);
              return (
                <div
                  key={s.id}
                  class={`opt ${selected ? 'selected' : ''} ${disabled ? 'disabled' : ''} ${off ? 'off' : ''}`}
                  title={off ? `可上時段：${availabilitySummary(s)}（仍可選，排班引擎不會自動排）` : undefined}
                  onClick={() => !disabled && toggle(s.id)}
                >
                  <input type="checkbox" checked={selected} disabled={disabled} readOnly />
                  <span class="swatch" style={{ background: s.color || 'transparent' }} />
                  <span>{s.short_name}</span>
                  <span class="tag">{tags.join(' · ')}</span>
                </div>
              );
            })}
          </div>
        ),
      )}
      <div class="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
        <button class="btn btn-sm" onClick={() => p.onChange([])} disabled={p.current.length === 0}>
          清空
        </button>
        <button class="btn btn-sm btn-primary" onClick={p.onClose}>
          完成
        </button>
      </div>
    </Popover>
  );
}
