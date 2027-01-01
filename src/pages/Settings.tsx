import { useEffect, useState } from 'preact/hooks';
import { db, deviceId, wipeLocalData } from '../lib/db';
import { useLive } from '../lib/hooks';
import { auth, isEditor } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { toast, useStore } from '../lib/store';
import { sync, syncNow, saveSettings } from '../lib/sync';
import { chooseBackupDir, clearBackupDir, ensurePermission, getBackupDir, supportsFSA } from '../lib/backup';
import { mergeSettings, SETTINGS_KEY, type AppSettings, type TaskRule } from '../lib/settings';
import type { Clinic, Shift, TaskType } from '../lib/types';
import { CLINICS, CLINIC_NAME, SHIFTS, SHIFT_NAME, TASK_COLOR, TASK_NAME, TASK_TYPES } from '../lib/types';
import { formatPrefer, parsePrefer } from '../lib/tasks';
import { WEEKDAY_ZH, fmtDateTime } from '../lib/dates';
import { Confirm } from '../components/ui';

function TextCommit(p: { value: string; onCommit: (v: string) => void; width?: number }) {
  const [v, setV] = useState(p.value);
  useEffect(() => setV(p.value), [p.value]);
  return <input value={v} style={{ width: p.width, border: '1px solid var(--line)', borderRadius: 4, padding: '2px 4px' }} onInput={(e) => setV(e.currentTarget.value)} onBlur={() => v !== p.value && p.onCommit(v.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} />;
}

export function SettingsPage() {
  const a = useStore(auth);
  const s = useStore(sync);
  const editor = isEditor(a.profile);
  const settingsQ = useLive(async () => mergeSettings((await db.settings.get(SETTINGS_KEY))?.value), []);
  const [form, setForm] = useState<AppSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (settingsQ.data && !dirty) setForm(settingsQ.data);
  }, [settingsQ.data]);

  // 備份資料夾
  const [dirName, setDirName] = useState<string | null>(null);
  const [perm, setPerm] = useState<'granted' | 'prompt' | 'none'>('none');
  const refreshDir = async () => {
    const h = await getBackupDir();
    if (!h) {
      setDirName(null);
      setPerm('none');
      return;
    }
    setDirName(h.name);
    setPerm((await ensurePermission(h, false)) ? 'granted' : 'prompt');
  };
  useEffect(() => {
    void refreshDir();
  }, []);

  const [confirmWipe, setConfirmWipe] = useState(false);
  const [pw, setPw] = useState({ a: '', b: '' });

  const set = (patch: Partial<AppSettings>) => {
    if (!form) return;
    setForm({ ...form, ...patch });
    setDirty(true);
  };

  const changePassword = async () => {
    if (!supabase || a.demo) return;
    if (pw.a.length < 6) return toast('密碼至少 6 碼', 'warn');
    if (pw.a !== pw.b) return toast('兩次密碼不一致', 'warn');
    const { error } = await supabase.auth.updateUser({ password: pw.a });
    if (error) toast(error.message, 'error');
    else {
      toast('密碼已更新', 'ok');
      setPw({ a: '', b: '' });
    }
  };

  return (
    <div class="page-narrow">
      <div class="card">
        <h2>Google Drive 自動備份（此裝置）</h2>
        {!supportsFSA() ? (
          <p class="muted small">此瀏覽器不支援直接寫入資料夾。請用電腦版 Chrome 或 Edge；手機仍可用「匯出 Excel」下載。</p>
        ) : (
          <>
            <p class="small">
              選一個 Google Drive 桌面版同步的資料夾（例如 <code>澤豐中醫文件\班表備份</code>）。之後每次儲存班表都會自動寫一份帶時間戳的 .xlsx 進去。授權只對這台電腦、這個瀏覽器有效。
            </p>
            <div class="row">
              <span>
                目前：{dirName ? <strong>{dirName}</strong> : <span class="muted">尚未選擇</span>}
                {dirName && <span class={`small ${perm === 'granted' ? 'muted' : ''}`} style={perm !== 'granted' ? { color: 'var(--warn)' } : undefined}> · {perm === 'granted' ? '已授權' : '需重新授權'}</span>}
              </span>
              <span class="grow" />
              {dirName && perm !== 'granted' && (
                <button
                  class="btn"
                  onClick={() =>
                    void getBackupDir().then(async (h) => {
                      if (h && (await ensurePermission(h, true))) toast('已授權', 'ok');
                      await refreshDir();
                    })
                  }
                >
                  重新授權
                </button>
              )}
              <button
                class="btn btn-primary"
                onClick={() =>
                  void chooseBackupDir()
                    .then(() => refreshDir())
                    .then(() => toast('已設定備份資料夾', 'ok'))
                    .catch((e) => e?.name !== 'AbortError' && toast((e as Error).message, 'error'))
                }
              >
                {dirName ? '更換資料夾' : '選擇資料夾'}
              </button>
              {dirName && (
                <button class="btn" onClick={() => void clearBackupDir().then(refreshDir)}>
                  取消
                </button>
              )}
            </div>
          </>
        )}
      </div>

      <div class="card">
        <h2>同步狀態</h2>
        <div class="small">
          {a.demo ? (
            '離線預覽模式：不同步。'
          ) : (
            <>
              {s.online ? '已連線' : '離線'}
              {s.syncing ? '，同步中…' : ''}
              {s.lastSync ? `，最後同步 ${fmtDateTime(s.lastSync)}` : ''}
              {s.pending ? `，待送出 ${s.pending} 筆` : ''}
              {s.error ? <span style={{ color: 'var(--danger)' }}>，錯誤：{s.error}</span> : ''}
            </>
          )}
        </div>
        {!a.demo && (
          <div class="row" style={{ marginTop: 8 }}>
            <button class="btn" onClick={() => void syncNow()} disabled={!s.online}>
              立即同步
            </button>
            <button class="btn" onClick={() => setConfirmWipe(true)} disabled={!s.online || s.pending > 0}>
              清除本機資料並重新下載
            </button>
          </div>
        )}
        <div class="muted small" style={{ marginTop: 8 }}>
          裝置 ID：<code>{deviceId().slice(0, 8)}</code>
        </div>
      </div>

      {!a.demo && supabase && (
        <div class="card">
          <h2>修改我的密碼</h2>
          <div class="row">
            <input type="password" placeholder="新密碼" value={pw.a} onInput={(e) => setPw({ ...pw, a: e.currentTarget.value })} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '5px 8px' }} />
            <input type="password" placeholder="再輸入一次" value={pw.b} onInput={(e) => setPw({ ...pw, b: e.currentTarget.value })} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '5px 8px' }} />
            <button class="btn" onClick={() => void changePassword()} disabled={!s.online}>
              更新密碼
            </button>
          </div>
        </div>
      )}

      {editor && form && (
        <div class="card">
          <div class="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>排班規則參數</h2>
            <span class="grow" />
            <button
              class="btn btn-primary"
              disabled={!dirty}
              onClick={() =>
                void saveSettings(form).then(() => {
                  setDirty(false);
                  toast('已儲存', 'ok');
                })
              }
            >
              儲存{dirty ? ' ●' : ''}
            </button>
          </div>
          <h3 class="small muted">診別時段</h3>
          <div class="field-row" style={{ maxWidth: 560 }}>
            {SHIFTS.map((sh) => (
              <label key={sh} class="field">
                <span>{SHIFT_NAME[sh]}</span>
                <input value={form.shiftTimes[sh]} onInput={(e) => set({ shiftTimes: { ...form.shiftTimes, [sh]: e.currentTarget.value } as Record<Shift, string> })} />
              </label>
            ))}
          </div>
          <h3 class="small muted">特休換算（特休帳以小時記，顯示「X 天 Y 小時」）</h3>
          <div class="field-row" style={{ maxWidth: 420 }}>
            <label class="field">
              <span>一天（整天特休）＝ 小時</span>
              <input type="number" min={1} max={24} step={0.5} value={form.leave.hoursPerDay} onInput={(e) => set({ leave: { ...form.leave, hoursPerDay: Number(e.currentTarget.value) || 8 } })} />
            </label>
            <label class="field">
              <span>半天（一個診）＝ 小時</span>
              <input type="number" min={0.5} max={12} step={0.5} value={form.leave.halfDayHours} onInput={(e) => set({ leave: { ...form.leave, halfDayHours: Number(e.currentTarget.value) || 4 } })} />
            </label>
          </div>
          <h3 class="small muted">每週固定休診（建立新班表時自動套用）</h3>
          {CLINICS.map((c) => (
            <div key={c} class="checks" style={{ marginBottom: 6 }}>
              <strong style={{ width: 48 }}>{CLINIC_NAME[c]}</strong>
              {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
                <label key={wd}>
                  <input
                    type="checkbox"
                    checked={form.weeklyClosures[c].includes(wd)}
                    onChange={(e) => {
                      const cur = form.weeklyClosures[c];
                      set({ weeklyClosures: { ...form.weeklyClosures, [c]: e.currentTarget.checked ? [...cur, wd].sort() : cur.filter((x) => x !== wd) } as Record<Clinic, number[]> });
                    }}
                  />
                  {WEEKDAY_ZH[wd]}
                </label>
              ))}
            </div>
          ))}
          <h3 class="small muted">休息日規則（正職每週 1 天，週日另計）</h3>
          {CLINICS.map((c) => {
            const r = form.restDay[c];
            return (
              <div key={c} class="card" style={{ padding: '8px 10px' }}>
                <strong>{CLINIC_NAME[c]}</strong>
                <div class="checks" style={{ margin: '4px 0' }}>
                  <span class="small muted">可排休息日的星期：</span>
                  {[1, 2, 3, 4, 5, 6].map((wd) => (
                    <label key={wd}>
                      <input
                        type="checkbox"
                        checked={r.allowedWeekdays.includes(wd)}
                        onChange={(e) => set({ restDay: { ...form.restDay, [c]: { ...r, allowedWeekdays: e.currentTarget.checked ? [...r.allowedWeekdays, wd].sort() : r.allowedWeekdays.filter((x) => x !== wd) } } })}
                      />
                      {WEEKDAY_ZH[wd]}
                    </label>
                  ))}
                </div>
                <div class="row">
                  <span class="small muted">每月上限：</span>
                  {[1, 2, 3, 4, 5, 6].map((wd) => (
                    <label key={wd} class="small">
                      {WEEKDAY_ZH[wd]}
                      <input
                        type="number"
                        min={0}
                        max={5}
                        style={{ width: 44, marginLeft: 2 }}
                        value={r.monthlyLimits[String(wd)] ?? ''}
                        placeholder="∞"
                        onInput={(e) => {
                          const v = e.currentTarget.value;
                          const ml = { ...r.monthlyLimits };
                          if (v === '') delete ml[String(wd)];
                          else ml[String(wd)] = Number(v);
                          set({ restDay: { ...form.restDay, [c]: { ...r, monthlyLimits: ml } } });
                        }}
                      />
                    </label>
                  ))}
                  <label class="small" style={{ marginLeft: 10 }}>
                    預設休息日
                    <select value={r.defaultWeekday ?? ''} onChange={(e) => set({ restDay: { ...form.restDay, [c]: { ...r, defaultWeekday: e.currentTarget.value === '' ? null : Number(e.currentTarget.value) } } })} style={{ marginLeft: 4 }}>
                      <option value="">無</option>
                      {[1, 2, 3, 4, 5, 6].map((wd) => (
                        <option key={wd} value={wd}>
                          {WEEKDAY_ZH[wd]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            );
          })}
          <div class="field-row" style={{ maxWidth: 560 }}>
            <label class="field">
              <span>兼職診數可浮動 ±</span>
              <input type="number" min={0} max={10} value={form.parttimeFlex} onInput={(e) => set({ parttimeFlex: Number(e.currentTarget.value) })} />
            </label>
            <label class="field">
              <span>雙醫師診 ≥ 此人數排 4 人</span>
              <input type="number" value={form.demand.dualThreshold} onInput={(e) => set({ demand: { ...form.demand, dualThreshold: Number(e.currentTarget.value) } })} />
            </label>
          </div>
          <h3 class="small muted">單醫師診人數門檻（第二階段排班引擎使用）</h3>
          <table class="list" style={{ maxWidth: 560 }}>
            <thead>
              <tr>
                <th>每診人數 &lt;</th>
                <th>排幾人</th>
                <th>崗位</th>
              </tr>
            </thead>
            <tbody>
              {form.demand.single.map((t, i) => (
                <tr key={i}>
                  <td>
                    {t.maxExclusive === null ? (
                      <span class="muted">以上</span>
                    ) : (
                      <input
                        type="number"
                        style={{ width: 70 }}
                        value={t.maxExclusive}
                        onInput={(e) => {
                          const single = form.demand.single.slice();
                          single[i] = { ...t, maxExclusive: Number(e.currentTarget.value) };
                          set({ demand: { ...form.demand, single } });
                        }}
                      />
                    )}
                  </td>
                  <td>
                    <input
                      type="number"
                      style={{ width: 60 }}
                      value={t.count}
                      onInput={(e) => {
                        const single = form.demand.single.slice();
                        single[i] = { ...t, count: Number(e.currentTarget.value) };
                        set({ demand: { ...form.demand, single } });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      value={t.positions}
                      onInput={(e) => {
                        const single = form.demand.single.slice();
                        single[i] = { ...t, positions: e.currentTarget.value };
                        set({ demand: { ...form.demand, single } });
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <label class="field" style={{ marginTop: 8 }}>
            <span>匯出表尾（{'{parttime}'} 會代入兼職診數）</span>
            <input value={form.footerTemplate} onInput={(e) => set({ footerTemplate: e.currentTarget.value })} />
          </label>

          <h3 class="small muted" style={{ marginTop: 16 }}>任務診預設（班表頁「套用任務診預設」使用）</h3>
          <p class="muted small">人員填班表顯示名，多人用「、」分隔＝輪流。偏好時段例：<code>二晚、四晚</code>（依序嘗試）。「限周診」：特約＝只排周醫師特約診、任何＝周醫師任何診（此時偏好時段只當排序）。</p>
          {CLINICS.map((c) => (
            <div key={c} style={{ marginBottom: 10 }}>
              <div class="row" style={{ marginBottom: 4 }}>
                <strong>{CLINIC_NAME[c]}</strong>
                <span class="grow" />
                <button
                  class="btn btn-sm"
                  onClick={() =>
                    set({
                      taskRules: {
                        ...form.taskRules,
                        [c]: [...form.taskRules[c], { id: crypto.randomUUID(), task: 'admin', assignees: [], frequency: 'weekly', prefer: [], zhou: null, weekSplit: null, enabled: true } as TaskRule],
                      },
                    })
                  }
                >
                  ＋ 規則
                </button>
              </div>
              <table class="list">
                <thead>
                  <tr>
                    <th>啟用</th>
                    <th>任務</th>
                    <th>人員</th>
                    <th>頻率</th>
                    <th>偏好時段</th>
                    <th>限周診</th>
                    <th>週分段</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {form.taskRules[c].map((r, i) => {
                    const upd = (patch: Partial<TaskRule>) => {
                      const rules = form.taskRules[c].slice();
                      rules[i] = { ...r, ...patch };
                      set({ taskRules: { ...form.taskRules, [c]: rules } });
                    };
                    return (
                      <tr key={r.id}>
                        <td>
                          <input type="checkbox" checked={r.enabled} onChange={(e) => upd({ enabled: e.currentTarget.checked })} />
                        </td>
                        <td>
                          <select value={r.task} style={{ background: TASK_COLOR[r.task] }} onChange={(e) => upd({ task: e.currentTarget.value as TaskType })}>
                            {TASK_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {TASK_NAME[t]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <TextCommit value={r.assignees.join('、')} width={90} onCommit={(v) => upd({ assignees: v.split(/[、,，\s/]+/).filter(Boolean) })} />
                        </td>
                        <td>
                          <select value={r.frequency} onChange={(e) => upd({ frequency: e.currentTarget.value as TaskRule['frequency'] })}>
                            <option value="weekly">每週 1 次</option>
                            <option value="biweekly">每 2 週 1 次</option>
                            <option value="monthly">每月 1 次</option>
                            <option value="per_session">每個符合的診</option>
                          </select>
                        </td>
                        <td>
                          <TextCommit value={formatPrefer(r.prefer)} width={110} onCommit={(v) => upd({ prefer: parsePrefer(v) })} />
                        </td>
                        <td>
                          <select value={r.zhou ?? ''} onChange={(e) => upd({ zhou: (e.currentTarget.value || null) as TaskRule['zhou'] })}>
                            <option value="">否</option>
                            <option value="special">特約</option>
                            <option value="any">任何</option>
                          </select>
                        </td>
                        <td>
                          {r.weekSplit ? (
                            <span class="row small" style={{ gap: 3, flexWrap: 'nowrap' }}>
                              前
                              <input type="number" min={1} max={5} style={{ width: 38 }} value={r.weekSplit.firstWeeks} onInput={(e) => upd({ weekSplit: { ...r.weekSplit!, firstWeeks: Number(e.currentTarget.value) } })} />
                              週
                              <TextCommit value={r.weekSplit.first} width={44} onCommit={(v) => upd({ weekSplit: { ...r.weekSplit!, first: v } })} />
                              之後
                              <TextCommit value={r.weekSplit.rest} width={44} onCommit={(v) => upd({ weekSplit: { ...r.weekSplit!, rest: v } })} />
                              <button class="btn-icon" onClick={() => upd({ weekSplit: null })}>
                                ✕
                              </button>
                            </span>
                          ) : (
                            <button class="btn btn-sm" onClick={() => upd({ weekSplit: { firstWeeks: 3, first: r.assignees[0] ?? '', rest: r.assignees[1] ?? '' } })}>
                              ＋
                            </button>
                          )}
                        </td>
                        <td>
                          <button class="btn-icon" title="刪除規則" onClick={() => set({ taskRules: { ...form.taskRules, [c]: form.taskRules[c].filter((_, j) => j !== i) } })}>
                            ✕
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      <div class="card muted small">
        助理排班系統 v{import.meta.env.VITE_APP_VERSION ?? '0.1.0'} · 澤豐中醫聯盟 · 離線可用（PWA）
      </div>

      {confirmWipe && (
        <Confirm
          title="清除本機資料"
          danger
          okText="清除並重新下載"
          text="會刪除這台裝置上的所有班表快取（含未儲存草稿），再從雲端重新下載。備份資料夾設定會保留。"
          onCancel={() => setConfirmWipe(false)}
          onOk={() => {
            setConfirmWipe(false);
            void wipeLocalData()
              .then(() => syncNow())
              .then(() => toast('已重新下載', 'ok'));
          }}
        />
      )}
    </div>
  );
}
