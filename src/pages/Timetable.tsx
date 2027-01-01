import { useEffect, useState } from 'preact/hooks';
import { db } from '../lib/db';
import { useLive } from '../lib/hooks';
import { toast } from '../lib/store';
import { saveTimetable, removeTimetable } from '../lib/sync';
import type { Clinic, Shift, Timetable } from '../lib/types';
import { CLINICS, CLINIC_NAME, SHIFTS, SHIFT_NAME } from '../lib/types';
import { defaultTimetable, parseSessionText, sessionKey, sessionLabel } from '../lib/timetable';
import { WEEKDAY_ZH, todayKey } from '../lib/dates';
import { Confirm, Prompt } from '../components/ui';

export function TimetablePage() {
  const q = useLive(() => db.timetables.toArray(), []);
  const list = (q.data ?? []).slice().sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const [selId, setSelId] = useState<string | null>(null);
  const [work, setWork] = useState<Timetable | null>(null);
  const [dirty, setDirty] = useState(false);
  const [dlg, setDlg] = useState<null | 'clone' | 'delete'>(null);

  const current = list.find((t) => t.id === selId) ?? list[0] ?? null;
  useEffect(() => {
    if (current && (!work || work.id !== current.id)) {
      setWork(structuredClone(current));
      setDirty(false);
    }
    if (!current) setWork(null);
  }, [current?.id, q.data]);

  const createDefault = async () => {
    await saveTimetable(defaultTimetable());
    toast('已建立 11511 版門診時間表', 'ok');
  };

  if (q.loading) return <div class="muted">載入中…</div>;
  if (!work) {
    return (
      <div class="page-narrow">
        <div class="card">
          <h2>門診時間表</h2>
          <p class="muted">尚無門診時間表。</p>
          <button class="btn btn-primary" onClick={() => void createDefault()}>
            建立預設（11511 版）
          </button>
        </div>
      </div>
    );
  }

  const setCell = (clinic: Clinic, wd: number, shift: Shift, text: string) => {
    const sessions = { ...work.sessions, [sessionKey(clinic, wd, shift)]: parseSessionText(text) };
    setWork({ ...work, sessions });
    setDirty(true);
  };

  const save = async () => {
    await saveTimetable(work);
    setDirty(false);
    toast('已儲存', 'ok');
  };

  return (
    <div class="page-narrow">
      <div class="card">
        <div class="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>門診時間表</h2>
          <select
            value={current?.id ?? ''}
            onChange={(e) => {
              setSelId(e.currentTarget.value);
            }}
          >
            {list.map((t) => (
              <option key={t.id} value={t.id}>
                {t.effective_from} 起{t.note ? `（${t.note}）` : ''}
              </option>
            ))}
          </select>
          <span class="grow" />
          <button class="btn btn-sm" onClick={() => setDlg('clone')}>
            另存為新版本
          </button>
          {list.length > 1 && (
            <button class="btn btn-sm" onClick={() => setDlg('delete')}>
              刪除此版
            </button>
          )}
          <button class="btn btn-primary" disabled={!dirty} onClick={() => void save()}>
            儲存{dirty ? ' ●' : ''}
          </button>
        </div>
        <div class="field-row" style={{ maxWidth: 560 }}>
          <label class="field">
            <span>生效日</span>
            <input
              type="date"
              value={work.effective_from}
              onInput={(e) => {
                setWork({ ...work, effective_from: e.currentTarget.value });
                setDirty(true);
              }}
            />
          </label>
          <label class="field">
            <span>版本備註</span>
            <input
              value={work.note ?? ''}
              onInput={(e) => {
                setWork({ ...work, note: e.currentTarget.value || null });
                setDirty(true);
              }}
            />
          </label>
        </div>
        <p class="muted small">
          每格填醫師姓，多位用「/」分隔，特約診在姓後加「*」或「(特約)」，無診留空或「—」。例：<code>蔣/周*</code>。排班時以「班表月份 1 日」適用的版本為準。
        </p>
        {CLINICS.map((clinic) => (
          <div key={clinic} style={{ marginBottom: 14 }}>
            <strong>{CLINIC_NAME[clinic]}</strong>
            <table class="tt-grid" style={{ marginTop: 4 }}>
              <thead>
                <tr>
                  <th style={{ width: 60 }} />
                  {[1, 2, 3, 4, 5, 6].map((wd) => (
                    <th key={wd}>{WEEKDAY_ZH[wd]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SHIFTS.map((sh) => (
                  <tr key={sh}>
                    <th>{SHIFT_NAME[sh]}</th>
                    {[1, 2, 3, 4, 5, 6].map((wd) => {
                      const k = sessionKey(clinic, wd, sh);
                      return (
                        <td key={k}>
                          <SessionInput value={sessionLabel(work.sessions[k]).replace('(特約)', '*')} onCommit={(t) => setCell(clinic, wd, sh, t)} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <div>
          <strong class="small">醫師</strong>
          <div class="row" style={{ marginTop: 4 }}>
            {work.doctors.map((d, i) => (
              <span key={i} class="chip">
                {d.key}＝{d.name}
                <button
                  class="btn-icon"
                  style={{ padding: '0 3px' }}
                  onClick={() => {
                    setWork({ ...work, doctors: work.doctors.filter((_, j) => j !== i) });
                    setDirty(true);
                  }}
                >
                  ✕
                </button>
              </span>
            ))}
            <AddDoctor
              onAdd={(key, name) => {
                setWork({ ...work, doctors: [...work.doctors, { key, name }] });
                setDirty(true);
              }}
            />
          </div>
        </div>
      </div>
      {dlg === 'clone' && (
        <Prompt
          title="另存為新版本"
          label="新版本生效日（YYYY-MM-DD）"
          initial={todayKey()}
          onCancel={() => setDlg(null)}
          onOk={(d) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
              toast('日期格式不正確', 'warn');
              return;
            }
            const t: Timetable = { ...structuredClone(work), id: crypto.randomUUID(), effective_from: d, note: null };
            void saveTimetable(t).then(() => {
              setSelId(t.id);
              setDlg(null);
              toast('已建立新版本', 'ok');
            });
          }}
        />
      )}
      {dlg === 'delete' && (
        <Confirm
          title="刪除此版時間表"
          danger
          okText="刪除"
          text={`確定刪除 ${work.effective_from} 起的版本？`}
          onCancel={() => setDlg(null)}
          onOk={() => {
            void removeTimetable(work.id).then(() => {
              setSelId(null);
              setDlg(null);
            });
          }}
        />
      )}
    </div>
  );
}

function SessionInput(p: { value: string; onCommit: (t: string) => void }) {
  const [v, setV] = useState(p.value);
  useEffect(() => setV(p.value), [p.value]);
  return <input value={v === '—' ? '' : v} placeholder="—" onInput={(e) => setV(e.currentTarget.value)} onBlur={() => v !== p.value && p.onCommit(v)} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} />;
}

function AddDoctor(p: { onAdd: (key: string, name: string) => void }) {
  const [k, setK] = useState('');
  const [n, setN] = useState('');
  return (
    <span class="row" style={{ gap: 4 }}>
      <input placeholder="姓" value={k} maxLength={2} style={{ width: 40 }} onInput={(e) => setK(e.currentTarget.value)} />
      <input placeholder="全名" value={n} style={{ width: 90 }} onInput={(e) => setN(e.currentTarget.value)} />
      <button
        class="btn btn-sm"
        disabled={!k.trim() || !n.trim()}
        onClick={() => {
          p.onAdd(k.trim(), n.trim());
          setK('');
          setN('');
        }}
      >
        ＋
      </button>
    </span>
  );
}
