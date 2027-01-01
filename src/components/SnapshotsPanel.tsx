import { useEffect, useState } from 'preact/hooks';
import type { LocalSchedule, ScheduleData, Snapshot, Staff } from '../lib/types';
import { fetchSnapshots, sync } from '../lib/sync';
import { useStore } from '../lib/store';
import { fmtDateTime, parseDateKey } from '../lib/dates';
import { lockLabel, parseCellKey } from '../lib/schedule';
import { CLINIC_NAME, SHIFT_NAME, POSITION_NAME } from '../lib/types';
import { Confirm } from './ui';

interface Props {
  schedule: LocalSchedule;
  staffById: Map<string, Staff>;
  canEdit: boolean;
  onRestore: (data: ScheduleData) => void;
}

export function diffSummary(a: ScheduleData, b: ScheduleData, staffById: Map<string, Staff>): string[] {
  const out: string[] = [];
  const keys = new Set([...Object.keys(a.cells), ...Object.keys(b.cells)]);
  const names = (ids: string[] | undefined) => (ids && ids.length ? ids.map((id) => staffById.get(id)?.short_name ?? '?').join('/') : '（空）');
  for (const k of [...keys].sort()) {
    const x = (a.cells[k] ?? []).join(',');
    const y = (b.cells[k] ?? []).join(',');
    if (x !== y) {
      const { date, clinic, shift, position } = parseCellKey(k);
      const { month, day } = parseDateKey(date);
      out.push(`${month}/${day} ${CLINIC_NAME[clinic]}${SHIFT_NAME[shift]}${POSITION_NAME[position]}：${names(a.cells[k])} → ${names(b.cells[k])}`);
    }
  }
  const lk = new Set([...Object.keys(a.locks), ...Object.keys(b.locks)]);
  for (const k of lk) {
    if (a.locks[k] !== b.locks[k]) {
      const [date, sid] = k.split('|');
      const { month, day } = parseDateKey(date);
      out.push(`${month}/${day} ${staffById.get(sid)?.short_name ?? '?'} 鎖定：${a.locks[k] ? lockLabel(a.locks[k]) : '無'} → ${b.locks[k] ? lockLabel(b.locks[k]) : '無'}`);
    }
  }
  const ck = new Set([...Object.keys(a.closed), ...Object.keys(b.closed)]);
  for (const k of ck) {
    if ((a.closed[k] ?? []).join() !== (b.closed[k] ?? []).join()) {
      const [date, clinic] = k.split('|');
      const { month, day } = parseDateKey(date);
      out.push(`${month}/${day} ${CLINIC_NAME[clinic as 'ZF' | 'ZP']} 休診：${(a.closed[k] ?? []).join('/') || '無'} → ${(b.closed[k] ?? []).join('/') || '無'}`);
    }
  }
  return out;
}

export function SnapshotsPanel(p: Props) {
  const { tick } = useStore(sync);
  const [list, setList] = useState<Snapshot[]>([]);
  const [open, setOpen] = useState<Snapshot | null>(null);
  const [confirm, setConfirm] = useState<Snapshot | null>(null);
  useEffect(() => {
    void fetchSnapshots(p.schedule.id).then(setList);
  }, [p.schedule.id, tick]);

  if (list.length === 0) return <div class="muted small">尚無快照。每次「儲存」都會自動留一份。</div>;
  return (
    <div>
      <div class="small muted" style={{ marginBottom: 6 }}>
        目前版次 rev {p.schedule.rev}
        {p.schedule.dirty ? '（有未儲存修改）' : ''}。點「差異」看該快照與目前內容的不同；「還原」會把該快照載入為目前內容（仍需按儲存）。
      </div>
      <table class="list">
        <thead>
          <tr>
            <th>rev</th>
            <th>時間</th>
            <th>標記</th>
            <th>裝置</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id}>
              <td>{s.rev}</td>
              <td>{fmtDateTime(s.saved_at)}</td>
              <td>{s.label ?? ''}</td>
              <td class="muted small">{s.device_id?.slice(0, 6) ?? ''}</td>
              <td class="row">
                <button class="btn btn-sm" onClick={() => setOpen(open?.id === s.id ? null : s)}>
                  差異
                </button>
                {p.canEdit && (
                  <button class="btn btn-sm" onClick={() => setConfirm(s)}>
                    還原
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {open && (
        <div class="card" style={{ marginTop: 8 }}>
          <strong>rev {open.rev} → 目前</strong>
          {(() => {
            const d = diffSummary(open.data, p.schedule.data, p.staffById);
            return d.length ? (
              <ul class="small" style={{ margin: '6px 0 0 16px' }}>
                {d.slice(0, 60).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
                {d.length > 60 && <li>…共 {d.length} 項</li>}
              </ul>
            ) : (
              <div class="muted small">內容相同</div>
            );
          })()}
        </div>
      )}
      {confirm && (
        <Confirm
          title="還原快照"
          text={`要把 rev ${confirm.rev}（${fmtDateTime(confirm.saved_at)}）載入為目前內容嗎？\n目前未儲存的修改會被取代；還原後仍需按「儲存」才會寫入雲端。`}
          onCancel={() => setConfirm(null)}
          onOk={() => {
            p.onRestore(structuredClone(confirm.data));
            setConfirm(null);
          }}
        />
      )}
    </div>
  );
}
