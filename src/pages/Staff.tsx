import { useRef, useState } from 'preact/hooks';
import { db } from '../lib/db';
import { useLive } from '../lib/hooks';
import { auth, isEditor, isOwner } from '../lib/auth';
import { toast, useStore } from '../lib/store';
import { saveStaff, removeStaff } from '../lib/sync';
import type { Availability, Clinic, EmploymentType, JobType, Staff } from '../lib/types';
import { CLINIC_NAME, CLINICS, EMPLOYMENT_NAME, JOB_NAME, SHIFTS, SHIFT_SHORT } from '../lib/types';
import { employmentOn } from '../lib/schedule';
import { STAFF_COLORS } from '../lib/seed';
import { downloadBundle, exportBundle, importBundle } from '../lib/transfer';
import { nowIso, todayKey, WEEKDAY_ZH } from '../lib/dates';
import { availabilityLine, availabilityOf, availabilitySummary, defaultAvailability, isAllowedSlot, isRestricted, maxPerDayFor, normalizeAvailability, setSlots, slotKey, toggleSlot, WEEKDAY_ORDER } from '../lib/availability';
import { mergeSettings, SETTINGS_KEY } from '../lib/settings';
import { buildLedger } from '../lib/leave';
import { LeaveLedgerModal, LeaveSummary } from '../components/LeaveLedger';
import { Confirm, Modal } from '../components/ui';

function blankStaff(): Staff {
  return {
    id: crypto.randomUUID(),
    name: '',
    short_name: '',
    home_clinic: 'ZF',
    job_type: 'assistant',
    employment: [{ type: 'fulltime', from: todayKey() }],
    hire_date: todayKey(),
    leave_date: null,
    can_cross_clinic: true,
    auto_schedule: true,
    parttime_ideal_sessions: null,
    training_from: null,
    training_to: null,
    color: '',
    availability: defaultAvailability(),
    is_active: true,
    sort_order: 100,
    note: null,
    updated_at: nowIso(),
  };
}

export function StaffPage() {
  const a = useStore(auth);
  const owner = isOwner(a.profile);
  const editor = isEditor(a.profile);
  const q = useLive(() => db.staff.toArray(), []);
  // 特休帳：已發布班表（扣除來源）＋手動調整
  const pubQ = useLive(() => db.schedules.filter((x) => x.is_published).toArray(), []);
  const adjQ = useLive(() => db.leaveAdj.toArray(), []);
  const settingsQ = useLive(async () => mergeSettings((await db.settings.get(SETTINGS_KEY))?.value), []);
  const settings = settingsQ.data ?? mergeSettings(null);
  const [ledgerFor, setLedgerFor] = useState<string | null>(null);
  const [edit, setEdit] = useState<Staff | null>(null);
  const [del, setDel] = useState<Staff | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [importErrors, setImportErrors] = useState<string[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const today = todayKey();
  const list = (q.data ?? [])
    .filter((s) => showInactive || s.is_active)
    .sort((x, y) => x.home_clinic.localeCompare(y.home_clinic) || x.sort_order - y.sort_order || x.name.localeCompare(y.name));

  const onImportFile = async (file: File) => {
    try {
      const json: unknown = JSON.parse(await file.text());
      const r = await importBundle(json);
      const parts = [`新增 ${r.created} 人`, `更新 ${r.updated} 人`];
      if (r.rules) parts.push('任務診規則已更新');
      if (r.doctors) parts.push(`醫師姓名已套用到 ${r.doctors} 份時間表`);
      toast(parts.join('、'), r.errors.length ? 'warn' : 'ok');
      if (r.errors.length) setImportErrors(r.errors);
    } catch (e) {
      toast(`匯入失敗：${(e as Error).message}`, 'warn');
    }
  };

  return (
    <div class="page-narrow">
      <div class="card">
        <div class="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>人員管理</h2>
          <span class="grow" />
          <label class="small">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.currentTarget.checked)} /> 顯示停用/離職
          </label>
          {editor && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (f) void onImportFile(f);
                }}
              />
              <button class="btn" title="載入私密資料檔（人員名單、任務診規則、醫師姓名）" onClick={() => fileRef.current?.click()}>
                匯入資料檔
              </button>
              <button class="btn" title="把目前人員、任務診規則、醫師姓名存成 JSON（私密，勿放進 repo）" onClick={() => void exportBundle().then(downloadBundle)}>
                匯出資料檔
              </button>
            </>
          )}
          <button class="btn btn-primary" onClick={() => setEdit(blankStaff())}>
            ＋ 新增人員
          </button>
        </div>
        {(q.data ?? []).length === 0 && (
          <p class="muted" style={{ margin: '6px 0 10px' }}>
            尚無人員。員工姓名不放在程式碼裡：請按「匯入資料檔」載入私密資料檔（JSON），或用「＋ 新增人員」逐一建立。
          </p>
        )}
        <table class="list">
          <thead>
            <tr>
              <th />
              <th>姓名</th>
              <th>顯示</th>
              <th>主院</th>
              <th>職類</th>
              <th>身分</th>
              <th>理想診數</th>
              <th>可上時段</th>
              <th>到職日</th>
              <th>特休餘額</th>
              <th>跨院</th>
              <th>自動排班</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => {
              const emp = employmentOn(s, today);
              const ledger = buildLedger(s, pubQ.data ?? [], adjQ.data ?? [], settings, today);
              return (
                <tr key={s.id} style={!s.is_active ? { opacity: 0.5 } : undefined}>
                  <td>{s.color && <span class="swatch" style={{ background: s.color }} />}</td>
                  <td>
                    {s.name}
                    {s.leave_date && <span class="muted small">（{s.leave_date} 離職）</span>}
                  </td>
                  <td>{s.short_name}</td>
                  <td>{CLINIC_NAME[s.home_clinic]}</td>
                  <td>{JOB_NAME[s.job_type]}</td>
                  <td>{EMPLOYMENT_NAME[emp]}</td>
                  <td>{emp === 'parttime' ? (s.parttime_ideal_sessions ?? '—') : ''}</td>
                  <td class="small" style={{ whiteSpace: 'nowrap' }} title={availabilityOf(s).note || undefined}>
                    {isRestricted(s) || emp === 'parttime' || availabilityOf(s).max_per_day !== null ? availabilityLine(s, emp) : ''}
                  </td>
                  <td>{s.hire_date ?? <span style={{ color: 'var(--warn)' }}>未填</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <LeaveSummary ledger={ledger} staff={s} settings={settings} />
                    {editor && ledger && (
                      <button class="btn btn-sm" style={{ marginLeft: 6 }} title="特休帳明細／強制設定剩餘" onClick={() => setLedgerFor(s.id)}>
                        特休帳
                      </button>
                    )}
                  </td>
                  <td>{s.can_cross_clinic ? '✔' : ''}</td>
                  <td>{s.auto_schedule ? '✔' : '手動'}</td>
                  <td class="row" style={{ flexWrap: 'nowrap' }}>
                    <button class="btn btn-sm" onClick={() => setEdit(structuredClone(s))}>
                      編輯
                    </button>
                    {owner && (
                      <button class="btn btn-sm" onClick={() => setDel(s)}>
                        刪除
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p class="muted small" style={{ marginTop: 10 }}>
          顏色用於班表休息日標示。特休帳：依到職日週年制自動給額度（勞基法），班表「發布」時扣除、撤回加回、到期自動歸零；按「特休帳」看明細或強制設定剩餘。離職請填「離職日」而非刪除，班表歷史才查得到。
        </p>
      </div>
      {edit && <StaffForm staff={edit} onClose={() => setEdit(null)} />}
      {ledgerFor &&
        (() => {
          const st = (q.data ?? []).find((x) => x.id === ledgerFor);
          return st ? <LeaveLedgerModal staff={st} schedules={pubQ.data ?? []} adjustments={adjQ.data ?? []} settings={settings} profile={a.profile} onClose={() => setLedgerFor(null)} /> : null;
        })()}
      {importErrors && (
        <Modal title="匯入結果：部分資料未套用" onClose={() => setImportErrors(null)} width={560}>
          <ul class="small">
            {importErrors.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </Modal>
      )}
      {del && (
        <Confirm
          title="刪除人員"
          danger
          okText="刪除"
          text={`確定刪除 ${del.name}？歷史班表中的這個人會變成「?」。建議改填離職日並停用。`}
          onCancel={() => setDel(null)}
          onOk={() => {
            void removeStaff(del.id).then(() => toast('已刪除', 'ok'));
            setDel(null);
          }}
        />
      )}
    </div>
  );
}

function StaffForm(p: { staff: Staff; onClose: () => void }) {
  const [s, setS] = useState<Staff>(p.staff);
  const set = (patch: Partial<Staff>) => setS({ ...s, ...patch });
  const emp = [...s.employment].sort((a, b) => a.from.localeCompare(b.from));
  const latest = emp[emp.length - 1]?.type ?? 'fulltime';
  // 可上時段（常規限制）
  const av = availabilityOf(s);
  const setAv = (a: Availability) => set({ availability: normalizeAvailability(a) });
  const toggleRow = (wd: number) => {
    const keys = SHIFTS.map((sh) => slotKey(wd, sh));
    const allOn = SHIFTS.every((sh) => isAllowedSlot(s, wd, sh));
    setAv(setSlots(av, keys, !allOn));
  };
  const toggleCol = (sh: (typeof SHIFTS)[number]) => {
    const keys = WEEKDAY_ORDER.map((wd) => slotKey(wd, sh));
    const allOn = WEEKDAY_ORDER.every((wd) => isAllowedSlot(s, wd, sh));
    setAv(setSlots(av, keys, !allOn));
  };

  const save = async () => {
    if (!s.name.trim() || !s.short_name.trim()) {
      toast('姓名與顯示名必填', 'warn');
      return;
    }
    if (!s.hire_date) {
      toast('請填到職日（特休計算用）', 'warn');
      return;
    }
    if (latest === 'parttime' && !s.parttime_ideal_sessions) {
      toast('兼職請填理想診數', 'warn');
      return;
    }
    // 兼職不排休息日，不保留顏色；轉正職時再選
    await saveStaff({ ...s, name: s.name.trim(), short_name: s.short_name.trim(), employment: emp, color: latest === 'parttime' ? '' : s.color, availability: normalizeAvailability(av) });
    toast('已儲存', 'ok');
    p.onClose();
  };

  return (
    <Modal
      title={p.staff.name ? `編輯：${p.staff.name}` : '新增人員'}
      onClose={p.onClose}
      width={640}
      footer={
        <>
          <button class="btn" onClick={p.onClose}>
            取消
          </button>
          <button class="btn btn-primary" onClick={() => void save()}>
            儲存
          </button>
        </>
      }
    >
      <div class="field-row">
        <label class="field">
          <span>姓名</span>
          <input value={s.name} onInput={(e) => set({ name: e.currentTarget.value })} />
        </label>
        <label class="field">
          <span>班表顯示名（2 字）</span>
          <input value={s.short_name} maxLength={4} onInput={(e) => set({ short_name: e.currentTarget.value })} />
        </label>
        <label class="field">
          <span>主院</span>
          <select value={s.home_clinic} onChange={(e) => set({ home_clinic: e.currentTarget.value as Clinic })}>
            {CLINICS.map((c) => (
              <option key={c} value={c}>
                {CLINIC_NAME[c]}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>職類</span>
          <select value={s.job_type} onChange={(e) => set({ job_type: e.currentTarget.value as JobType, auto_schedule: e.currentTarget.value === 'supervisor' ? false : s.auto_schedule })}>
            {(Object.keys(JOB_NAME) as JobType[]).map((j) => (
              <option key={j} value={j}>
                {JOB_NAME[j]}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <span>到職日（特休週年制起算）</span>
          <input type="date" value={s.hire_date ?? ''} onInput={(e) => set({ hire_date: e.currentTarget.value || null })} />
        </label>
        <label class="field">
          <span>離職日（留空＝在職）</span>
          <input type="date" value={s.leave_date ?? ''} onInput={(e) => set({ leave_date: e.currentTarget.value || null })} />
        </label>
      </div>

      <div class="card" style={{ padding: '8px 10px' }}>
        <div class="row" style={{ marginBottom: 4 }}>
          <strong class="small">身分（正職／兼職）歷史</strong>
          <span class="muted small">— 轉職時新增一列並填生效日</span>
          <span class="grow" />
          <button class="btn btn-sm" onClick={() => set({ employment: [...emp, { type: latest === 'fulltime' ? 'parttime' : 'fulltime', from: todayKey() }] })}>
            ＋ 變更身分
          </button>
        </div>
        {emp.map((e, i) => (
          <div key={i} class="row" style={{ marginBottom: 4 }}>
            <select
              value={e.type}
              onChange={(ev) => {
                const n = emp.slice();
                n[i] = { ...e, type: ev.currentTarget.value as EmploymentType };
                set({ employment: n });
              }}
            >
              <option value="fulltime">正職</option>
              <option value="parttime">兼職</option>
            </select>
            <span class="small muted">自</span>
            <input
              type="date"
              value={e.from}
              onInput={(ev) => {
                const n = emp.slice();
                n[i] = { ...e, from: ev.currentTarget.value };
                set({ employment: n });
              }}
            />
            {emp.length > 1 && (
              <button class="btn-icon" onClick={() => set({ employment: emp.filter((_, j) => j !== i) })} title="移除">
                ✕
              </button>
            )}
          </div>
        ))}
        {latest === 'parttime' && (
          <label class="field" style={{ maxWidth: 260, marginTop: 6 }}>
            <span>兼職理想診數／月（排班可上下 2 診）</span>
            <input type="number" min={1} max={40} value={s.parttime_ideal_sessions ?? ''} onInput={(e) => set({ parttime_ideal_sessions: e.currentTarget.value ? Number(e.currentTarget.value) : null })} />
          </label>
        )}
      </div>

      <div class="card" style={{ padding: '8px 10px', marginTop: 8 }}>
        <div class="row" style={{ marginBottom: 6 }}>
          <strong class="small">可上時段（常規限制）</strong>
          <span class="muted small">
            — 目前：{availabilitySummary(s)} · 每日最多 {maxPerDayFor(s, latest)} 診
          </span>
          <span class="grow" />
          <button class="btn btn-sm" onClick={() => setAv({ ...av, allowed: null })} title="取消所有限制">
            全部可上
          </button>
          <button class="btn btn-sm" onClick={() => setAv({ ...av, allowed: [] })} title="先清空，再勾選可上的格子">
            全部清除
          </button>
        </div>
        <div class="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <table class="avail-grid">
            <thead>
              <tr>
                <th style={{ cursor: 'default' }} />
                {SHIFTS.map((sh) => (
                  <th key={sh} title="點一下切換整欄" onClick={() => toggleCol(sh)}>
                    {SHIFT_SHORT[sh]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {WEEKDAY_ORDER.map((wd) => (
                <tr key={wd}>
                  <td class="wd" title="點一下切換整列" onClick={() => toggleRow(wd)}>
                    {WEEKDAY_ZH[wd]}
                  </td>
                  {SHIFTS.map((sh) => {
                    const on = isAllowedSlot(s, wd, sh);
                    return (
                      <td key={sh} class={`slot ${on ? 'on' : ''}`} onClick={() => setAv(toggleSlot(av, wd, sh))}>
                        <input type="checkbox" checked={on} readOnly />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label class="field">
              <span>每日最多幾診（留空＝依身分：兼職 1、正職 2）</span>
              <input
                type="number"
                min={1}
                max={3}
                value={av.max_per_day ?? ''}
                placeholder={latest === 'parttime' ? '1' : '2'}
                onInput={(e) => setAv({ ...av, max_per_day: e.currentTarget.value ? Number(e.currentTarget.value) : null })}
              />
            </label>
            <label class="field">
              <span>說明（給排班的人看，例：只上晚診與週六，一天一診）</span>
              <textarea rows={3} value={av.note} onInput={(e) => setAv({ ...av, note: e.currentTarget.value })} />
            </label>
            <p class="muted small" style={{ margin: 0 }}>
              排到時段外時：檢核面板出現黃色警示、選人下拉排在最後並標「時段外」，仍可手動選（臨時支援）；之後的自動排班不會排進去。
            </p>
          </div>
        </div>
      </div>

      <div class="checks" style={{ margin: '8px 0' }}>
        <label>
          <input type="checkbox" checked={s.can_cross_clinic} onChange={(e) => set({ can_cross_clinic: e.currentTarget.checked })} /> 可跨院支援
        </label>
        <label>
          <input type="checkbox" checked={s.auto_schedule} onChange={(e) => set({ auto_schedule: e.currentTarget.checked })} /> 參與自動排班
        </label>
        <label>
          <input type="checkbox" checked={s.is_active} onChange={(e) => set({ is_active: e.currentTarget.checked })} /> 在職/啟用
        </label>
      </div>
      <div class="field-row">
        <label class="field">
          <span>訓練中 自</span>
          <input type="date" value={s.training_from ?? ''} onInput={(e) => set({ training_from: e.currentTarget.value || null })} />
        </label>
        <label class="field">
          <span>訓練中 至</span>
          <input type="date" value={s.training_to ?? ''} onInput={(e) => set({ training_to: e.currentTarget.value || null })} />
        </label>
        <label class="field">
          <span>排序</span>
          <input type="number" value={s.sort_order} onInput={(e) => set({ sort_order: Number(e.currentTarget.value) })} />
        </label>
      </div>
      {latest === 'parttime' ? (
        <div class="field">
          <span>休息日顏色</span>
          <span class="muted small">兼職不排休息日，不需顏色（轉正職後再選）</span>
        </div>
      ) : (
        <div class="field">
          <span>休息日顏色（正職建議選一個，班表休息日列會用此色標示）</span>
          <div class="row">
            <div class="palette">
              <button type="button" class={s.color ? '' : 'sel'} style={{ background: '#fff', fontSize: 10 }} title="無顏色" onClick={() => set({ color: '' })}>
                無
              </button>
              {STAFF_COLORS.map((c) => (
                <button key={c} type="button" class={s.color.toUpperCase() === c ? 'sel' : ''} style={{ background: c }} onClick={() => set({ color: c })} />
              ))}
            </div>
            <input type="color" value={s.color || '#FFFFFF'} onInput={(e) => set({ color: e.currentTarget.value.toUpperCase() })} />
          </div>
        </div>
      )}
      <label class="field">
        <span>備註</span>
        <input value={s.note ?? ''} onInput={(e) => set({ note: e.currentTarget.value || null })} />
      </label>
    </Modal>
  );
}
