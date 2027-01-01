import { useEffect, useMemo, useState } from 'preact/hooks';
import { db } from '../lib/db';
import { useLive, useLocalState } from '../lib/hooks';
import { auth, canEditClinic, isEditor } from '../lib/auth';
import { toast, useStore } from '../lib/store';
import { sync, stashSchedule, commitSchedule, removeSchedule, publishSchedule, unpublishSchedule, discardLocal, bump } from '../lib/sync';
import type { Clinic, Issue, LocalSchedule, LockValue, Position, ScheduleData, Shift, Staff, TaskType } from '../lib/types';
import { CLINICS, CLINIC_NAME, SHIFTS, SHIFT_NAME, SHIFT_SHORT, TASK_COLOR, TASK_NAME, TASK_SHORT, TASK_TYPES } from '../lib/types';
import { buildLedger, fmtHours, publishPreview, rocDate } from '../lib/leave';
import { applyTaskDefaults, clearAllTasks } from '../lib/tasks';
import { LAYOUT, clinicColumns } from '../lib/layout';
import { monthDates, rocMonthLabel, addMonths, currentMonthKey, weekdayOf, WEEKDAY_ZH, parseDateKey, todayKey, nowStamp, fmtDateTime, parseMonthKey, toRoc } from '../lib/dates';
import { mergeSettings, SETTINGS_KEY } from '../lib/settings';
import { newSchedule, cellKey, withCell, withLock, withClosed, withNote, withTask, taskOf, clearDay, buildIndex, autoNote, noteText, closedShifts, isFullyClosed, locksOn, lockLabel, validate, personStats, employmentOn, applyWeeklyClosures } from '../lib/schedule';
import { timetableFor } from '../lib/timetable';
import { downloadBlob, writeBackupFile, getBackupDir } from '../lib/backup';

// ExcelJS 體積大，用到時才載入
const excel = () => import('../lib/excel');
import { Confirm, Modal, Prompt } from '../components/ui';
import { CellPicker } from '../components/CellPicker';
import { DayMenu } from '../components/DayMenu';
import { StatsPanel } from '../components/StatsPanel';
import { SnapshotsPanel } from '../components/SnapshotsPanel';

type PickerState = { anchor: DOMRect; key: string; date: string; clinic: Clinic; shift: Shift; position: Position; label: string };
type DayState = { anchor: DOMRect; date: string };

export function ScheduleEditor() {
  const a = useStore(auth);
  const s = useStore(sync);
  const profile = a.profile!;
  const editor = isEditor(profile);

  const [month, setMonth] = useLocalState('sch.month', currentMonthKey(1));
  const [view, setView] = useLocalState<'both' | Clinic>('sch.view', 'both');
  const [selMap, setSelMap] = useLocalState<Record<string, string>>('sch.selected', {});
  const [autoBackup, setAutoBackup] = useLocalState('sch.autoBackup', true);
  const [tab, setTab] = useLocalState<'stats' | 'issues' | 'snapshots'>('sch.tab', 'stats');

  const staffQ = useLive(() => db.staff.toArray(), []);
  const settingsQ = useLive(async () => mergeSettings((await db.settings.get(SETTINGS_KEY))?.value), []);
  const ttQ = useLive(() => db.timetables.toArray(), []);
  const listQ = useLive(() => db.schedules.where('year_month').equals(month).toArray(), [month]);
  // 特休帳：所有已發布班表（扣除來源）＋手動調整
  const pubQ = useLive(() => db.schedules.filter((x) => x.is_published).toArray(), []);
  const adjQ = useLive(() => db.leaveAdj.toArray(), []);

  const staff = useMemo(() => (staffQ.data ?? []).slice().sort((x, y) => x.home_clinic.localeCompare(y.home_clinic) || x.sort_order - y.sort_order), [staffQ.data]);
  const staffById = useMemo(() => new Map(staff.map((x) => [x.id, x])), [staff]);
  const settings = settingsQ.data ?? mergeSettings(null);
  const list = useMemo(() => (listQ.data ?? []).slice().sort((x, y) => x.created_at.localeCompare(y.created_at)), [listQ.data]);
  const dates = useMemo(() => monthDates(month), [month]);
  const timetable = useMemo(() => timetableFor(ttQ.data ?? [], dates[0]), [ttQ.data, dates]);

  // 員工只看正式版
  const currentId = editor ? (selMap[month] && list.some((x) => x.id === selMap[month]) ? selMap[month] : (list.find((x) => x.is_published)?.id ?? list[list.length - 1]?.id)) : (list.find((x) => x.is_published)?.id ?? list[list.length - 1]?.id);

  const [work, setWork] = useState<LocalSchedule | null>(null);
  useEffect(() => {
    const found = list.find((x) => x.id === currentId) ?? null;
    if (!found) {
      setWork(null);
      return;
    }
    setWork((prev) => {
      if (!prev || prev.id !== found.id) return found;
      if (!prev.dirty) return found;
      if (found.base_rev !== prev.base_rev) {
        // 雲端（或本機示範）已收到存檔：內容沒再改過就視為乾淨，否則只更新版次資訊、保留未存修改
        const same = !found.dirty && prev.name === found.name && JSON.stringify(prev.data) === JSON.stringify(found.data);
        return same ? found : { ...prev, rev: found.rev, base_rev: found.base_rev, is_published: found.is_published, published_at: found.published_at };
      }
      return prev.is_published === found.is_published ? prev : { ...prev, is_published: found.is_published, published_at: found.published_at };
    });
  }, [list, currentId]);

  // 自動暫存到本機（300ms）
  useEffect(() => {
    if (!work || !work.dirty) return;
    const t = window.setTimeout(() => void stashSchedule(work), 300);
    return () => window.clearTimeout(t);
  }, [work]);

  // 正式版（已發布）唯讀：任何修改都不吃
  const update = (fn: (d: ScheduleData) => ScheduleData) => setWork((prev) => (prev && !prev.is_published ? { ...prev, data: fn(prev.data), dirty: true } : prev));

  const { byDate } = useMemo(() => buildIndex(work?.data ?? { cells: {}, locks: {}, closed: {}, notes: {} }), [work?.data]);
  const issues = useMemo<Issue[]>(() => (work ? validate(work.data, month, staffById, settings) : []), [work?.data, month, staffById, settings]);
  const issueMap = useMemo(() => {
    const m = new Map<string, 'error' | 'warn'>();
    for (const i of issues) {
      if (!i.date || i.severity === 'info') continue;
      const keys: string[] = [];
      if (i.clinic && i.shift) keys.push(`${i.date}|${i.clinic}|${i.shift}`);
      else if (i.shift) for (const c of CLINICS) keys.push(`${i.date}|${c}|${i.shift}`);
      for (const k of keys) {
        const prev = m.get(k);
        if (i.severity === 'error' || !prev) m.set(k, i.severity);
      }
    }
    return m;
  }, [issues]);
  const stats = useMemo(() => (work ? personStats(work.data, dates, staffById) : new Map()), [work?.data, dates, staffById]);
  const errCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warn').length;

  const [picker, setPicker] = useState<PickerState | null>(null);
  const [dayMenu, setDayMenu] = useState<DayState | null>(null);
  const [hlDate, setHlDate] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | { kind: 'new' | 'copy' | 'rename' } | { kind: 'delete' } | { kind: 'discard' } | { kind: 'tasks' } | { kind: 'clearTasks' } | { kind: 'publish' } | { kind: 'unpublish' }>(null);
  const [taskLog, setTaskLog] = useState<string[] | null>(null);

  const clinicsShown: Clinic[] = view === 'both' ? CLINICS : [view];
  const published = Boolean(work?.is_published);
  const canEdit = (c: Clinic) => editor && !published && canEditClinic(profile, c);
  const conflict = work ? s.conflicts[work.id] : undefined;
  // 發布條件：已儲存且已上傳、同月沒有別的正式版、沒有雲端衝突
  const otherPublished = work ? list.find((x) => x.is_published && x.id !== work.id) : undefined;
  const canPublish = Boolean(work) && !published && work!.base_rev > 0 && !work!.dirty && !otherPublished && !conflict;
  const publishHint = !work
    ? ''
    : work.base_rev === 0 || work.dirty
      ? '請先儲存（離線時要等上傳完成）'
      : otherPublished
        ? `本月已有正式版「${otherPublished.name}」，請先撤回發布`
        : conflict
          ? '請先處理雲端衝突'
          : '發布為正式版：員工看得到、此版鎖定唯讀、特休從餘額扣除';
  // 我的特休餘額（帳號有對應人員時）
  const myStaff = profile.staff_id ? staffById.get(profile.staff_id) : undefined;
  const myLedger = useMemo(() => (myStaff ? buildLedger(myStaff, pubQ.data ?? [], adjQ.data ?? [], settings) : null), [myStaff, pubQ.data, adjQ.data, settings]);

  // Ctrl+S
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (work?.dirty) void save();
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  });

  const suggestName = () => {
    const names = new Set(list.map((x) => x.name));
    if (!names.has('原')) return '原';
    if (!names.has('改')) return '改';
    for (let i = 2; i < 50; i++) if (!names.has(`改${i}`)) return `改${i}`;
    return `版本${list.length + 1}`;
  };

  const createVersion = async (name: string, copyFrom?: ScheduleData) => {
    if (list.some((x) => x.name === name)) {
      toast('已有同名版本', 'warn');
      return;
    }
    const sch = newSchedule(month, name, settings);
    if (copyFrom) sch.data = structuredClone(copyFrom);
    await stashSchedule(sch);
    setSelMap({ ...selMap, [month]: sch.id });
    bump();
  };

  const save = async (label?: string) => {
    if (!work) return;
    await stashSchedule(work);
    await commitSchedule(work.id, label ?? null);
    if (a.demo) toast('已儲存（本機）', 'ok');
    else if (!s.online) toast('已存在本機，連線後會自動上傳', 'warn');
    else toast('已儲存', 'ok');
    if (autoBackup && (await getBackupDir())) void doBackup(false, work);
  };

  const exportXlsx = async () => {
    if (!work) return;
    const { scheduleToBlob, scheduleFileName } = await excel();
    const blob = await scheduleToBlob(work, staff, settings);
    downloadBlob(blob, scheduleFileName(work));
  };

  const doBackup = async (interactive: boolean, target?: LocalSchedule) => {
    const w = target ?? work;
    if (!w) return;
    const { scheduleToBlob, scheduleFileName } = await excel();
    const blob = await scheduleToBlob(w, staff, settings);
    const r = await writeBackupFile(scheduleFileName(w, nowStamp()), blob, interactive);
    if (r.result === 'ok') toast('已備份到 Drive 資料夾', 'ok');
    else if (r.result === 'no-dir') {
      if (interactive) toast('尚未選擇備份資料夾，請到「設定」頁選擇', 'warn');
    } else if (r.result === 'no-permission') toast('瀏覽器尚未允許寫入備份資料夾，請到「設定」頁重新授權', 'warn');
    else toast(`備份失敗：${r.message}`, 'error');
  };

  const openPicker = (e: MouseEvent, date: string, clinic: Clinic, shift: Shift, position: Position, label: string) => {
    if (!canEdit(clinic)) return;
    const anchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDayMenu(null);
    setPicker({ anchor, key: cellKey(date, clinic, shift, position), date, clinic, shift, position, label });
  };
  const openDay = (e: MouseEvent, date: string) => {
    const anchor = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPicker(null);
    setDayMenu({ anchor, date });
  };

  const { year, month: mm } = parseMonthKey(month);

  if (staffQ.loading || settingsQ.loading || listQ.loading) return <div class="muted">載入中…</div>;

  return (
    <div>
      <div class="toolbar">
        <button class="btn" onClick={() => setMonth(addMonths(month, -1))} title="上個月">
          ◀
        </button>
        <span class="month-label">{rocMonthLabel(month)}</span>
        <button class="btn" onClick={() => setMonth(addMonths(month, 1))} title="下個月">
          ▶
        </button>
        <input type="month" value={month} onChange={(e) => e.currentTarget.value && setMonth(e.currentTarget.value)} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '3px 6px' }} />
        <span class="sep" />
        {editor ? (
          <>
            <span class="muted small">版本</span>
            <select value={work?.id ?? ''} onChange={(e) => setSelMap({ ...selMap, [month]: e.currentTarget.value })} style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid var(--line)' }}>
              {list.length === 0 && <option value="">（尚無版本）</option>}
              {list.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.is_published ? '★ ' : ''}
                  {x.name}
                  {x.dirty ? ' ●' : ''}
                </option>
              ))}
            </select>
            <button class="btn btn-sm" onClick={() => setDlg({ kind: 'new' })} title="建立空白新版本">
              ＋新版本
            </button>
            {work && (
              <>
                <button class="btn btn-sm" onClick={() => setDlg({ kind: 'copy' })} title="複製目前版本為新版本">
                  複製
                </button>
                <button class="btn btn-sm" disabled={published} onClick={() => setDlg({ kind: 'rename' })}>
                  重新命名
                </button>
                <button class="btn btn-sm" disabled={published} title={published ? '正式版要先撤回發布才能刪除' : undefined} onClick={() => setDlg({ kind: 'delete' })}>
                  刪除
                </button>
                {published ? (
                  <button class="btn btn-sm" title={`已發布${work.published_at ? ' ' + fmtDateTime(work.published_at) : ''}。撤回後才能修改，或改發布別的版本；已扣的特休會加回。`} onClick={() => setDlg({ kind: 'unpublish' })}>
                    ★ 正式版 · 撤回發布
                  </button>
                ) : (
                  <button class="btn btn-sm" disabled={!canPublish} title={publishHint} onClick={() => setDlg({ kind: 'publish' })}>
                    發布
                  </button>
                )}
              </>
            )}
            <span class="sep" />
            <button class="btn btn-primary" disabled={!work?.dirty} onClick={() => void save()} title="Ctrl+S">
              儲存{work?.dirty ? ' ●' : ''}
            </button>
            {work && (
              <button class="btn" disabled={published} onClick={() => setDlg({ kind: 'tasks' })} title="依設定頁的任務診規則，把行政診／電話關懷／盤點排進行政格">
                套用任務診預設
              </button>
            )}
          </>
        ) : (
          <span class="muted small">{work ? (work.is_published ? '正式版' : '尚未發布正式版，顯示最新草稿') : ''}</span>
        )}
        <button class="btn" disabled={!work} onClick={() => void exportXlsx()}>
          匯出 Excel
        </button>
        {editor && (
          <button class="btn" disabled={!work} onClick={() => void doBackup(true)} title="寫一份 .xlsx 到設定頁選擇的 Google Drive 資料夾">
            備份到 Drive
          </button>
        )}
        <span class="grow" />
        <div class="row" style={{ gap: 2 }}>
          {(['both', 'ZF', 'ZP'] as const).map((v) => (
            <button key={v} class={`btn btn-sm ${view === v ? 'btn-primary' : ''}`} onClick={() => setView(v)}>
              {v === 'both' ? '兩院' : CLINIC_NAME[v]}
            </button>
          ))}
        </div>
      </div>

      {myLedger?.current && (
        <div class="small muted" style={{ margin: '-4px 0 8px' }}>
          我的特休餘額：<strong class={myLedger.current.balanceHours < 0 ? 'neg' : ''}>{fmtHours(myLedger.current.balanceHours, settings.leave.hoursPerDay)}</strong>（本期至 {rocDate(myLedger.current.period.to)}，已發布班表的特休已扣）
        </div>
      )}
      {published && work && (
        <div class="banner pub-banner small">
          ★ 正式版{work.published_at ? `（${fmtDateTime(work.published_at)} 發布）` : ''}— 唯讀，員工看到的就是這一版，特休已從餘額扣除。
          {editor ? ' 要修改請先「撤回發布」；或「複製」成新版本編輯，發布新版前也要先撤回這一版。' : ''}
        </div>
      )}
      {conflict && work && (
        <div class="banner banner-warn small">
          <span>
            雲端有另一台裝置存的新版本（rev {conflict.serverRev}，{fmtDateTime(conflict.serverUpdatedAt)}）。你目前有未儲存的修改：按「儲存」會以你的版本覆蓋雲端（雲端版會保留為快照），或
          </span>
          <button class="btn btn-sm" onClick={() => setDlg({ kind: 'discard' })}>
            捨棄本機修改，改用雲端版
          </button>
        </div>
      )}

      {!work ? (
        <div class="card">
          <p class="muted">
            {rocMonthLabel(month)} 尚無班表版本。
            {editor ? '按「＋新版本」建立（會自動套用每週固定休診：週日兩院、澤沛週三）。' : '請等主管排好並發布。'}
          </p>
          {editor && (
            <button class="btn btn-primary" onClick={() => void createVersion('原')}>
              建立 {rocMonthLabel(month)} 班表
            </button>
          )}
        </div>
      ) : (
        <div class="grid-wrap">
          <table class="grid">
            <thead>
              <tr>
                {clinicsShown.map((clinic, ci) => (
                  <>
                    {ci > 0 && <th class="gap" rowSpan={3} />}
                    <th colSpan={2} class={ci === 0 ? 'sticky-l' : ''} />
                    <th colSpan={clinicColumns(clinic).length}>
                      {toRoc(year)}年 {mm}月份班表({CLINIC_NAME[clinic]})
                    </th>
                    <th rowSpan={3}>備註</th>
                  </>
                ))}
              </tr>
              <tr>
                {clinicsShown.map((clinic, ci) => (
                  <>
                    <th colSpan={2} class={ci === 0 ? 'sticky-l' : ''} />
                    {SHIFTS.map((sh) => (
                      <th key={clinic + sh} colSpan={LAYOUT[clinic][sh].length} title={settings.shiftTimes[sh]}>
                        {SHIFT_NAME[sh]}
                      </th>
                    ))}
                  </>
                ))}
              </tr>
              <tr>
                {clinicsShown.map((clinic, ci) => (
                  <>
                    <th class={ci === 0 ? 'sticky-l' : ''} style={{ minWidth: 34 }}>
                      星期
                    </th>
                    <th class={ci === 0 ? 'sticky-l2' : ''} style={{ minWidth: 34 }}>
                      日期
                    </th>
                    {clinicColumns(clinic).map((cd, i) => (
                      <th key={i}>{cd.label}</th>
                    ))}
                  </>
                ))}
              </tr>
            </thead>
            <tbody>
              {dates.map((date) => {
                const wd = weekdayOf(date);
                const { day } = parseDateKey(date);
                const locks = locksOn(work.data, date);
                return (
                  <tr key={date} id={`row-${date}`} class={`${date === todayKey() ? 'today' : ''} ${hlDate === date ? 'hl' : ''}`}>
                    {clinicsShown.map((clinic, ci) => {
                      const cols = clinicColumns(clinic);
                      const closed = closedShifts(work.data, date, clinic);
                      const full = isFullyClosed(work.data, date, clinic);
                      const manual = work.data.notes[`${date}|${clinic}`];
                      const clinicLocks = locks.map((l) => ({ ...l, staff: staffById.get(l.staffId) })).filter((l) => l.staff && l.staff.home_clinic === clinic);
                      const rests = clinicLocks.filter((l) => l.lock === 'rest');
                      const restFill = rests.length === 1 && rests[0].staff!.color ? { background: rests[0].staff!.color } : undefined;
                      const parts = autoNote(work.data, byDate, date, clinic, staffById);
                      return (
                        <>
                          {ci > 0 && <td class="gap" />}
                          <td class={`daycell ${wd === 0 ? 'sun' : ''} ${ci === 0 ? 'sticky-l' : ''}`} style={restFill} onClick={(e) => openDay(e, date)} title="點選：休診／鎖定／備註">
                            {WEEKDAY_ZH[wd]}
                          </td>
                          <td class={`daycell ${ci === 0 ? 'sticky-l2' : ''}`} style={restFill} onClick={(e) => openDay(e, date)} title={clinicLocks.map((l) => `${l.staff!.short_name} ${lockLabel(l.lock)}`).join('\n')}>
                            {day}
                            {clinicLocks.length > 0 && (
                              <div class="dots">
                                {clinicLocks.map((l) => (
                                  <i key={l.staffId} class={`${l.type} ${l.shift ? 'half' : ''}`} style={{ background: l.staff!.color || '#BBBBBB' }} />
                                ))}
                              </div>
                            )}
                          </td>
                          {full ? (
                            <td class="closed" colSpan={cols.length} onClick={(e) => openDay(e, date)}>
                              {manual && /休診/.test(manual) ? manual : '休診'}
                            </td>
                          ) : (
                            SHIFTS.map((shift) =>
                              closed.includes(shift) ? (
                                <td key={shift} class="closed" colSpan={LAYOUT[clinic][shift].length} onClick={(e) => openDay(e, date)}>
                                  休診
                                </td>
                              ) : (
                                LAYOUT[clinic][shift].map((cd) => {
                                  const key = cellKey(date, clinic, shift, cd.position);
                                  const ids = work.data.cells[key] ?? [];
                                  const task = work.data.tasks?.[key];
                                  const sev = issueMap.get(`${date}|${clinic}|${shift}`);
                                  const ro = !canEdit(clinic);
                                  const mine = Boolean(profile.staff_id && ids.includes(profile.staff_id));
                                  return (
                                    <td
                                      key={key}
                                      class={`cell ${ro ? 'ro' : ''} ${(ids.length || task) && sev ? sev : ''} ${mine ? 'mine' : ''} ${ids.length > 1 ? 'twoNames' : ''}`}
                                      style={task ? { background: TASK_COLOR[task] } : undefined}
                                      title={task ? TASK_NAME[task] : undefined}
                                      onClick={(e) => openPicker(e, date, clinic, shift, cd.position, cd.label)}
                                    >
                                      {task && ids.length === 0 && <span class="muted small">{TASK_SHORT[task]}?</span>}
                                      {task && /big/.test(task) && ids.length > 0 && <span class="small">(大)</span>}
                                      {ids.map((id) => {
                                        const st = staffById.get(id);
                                        if (!st) return <span class="name">?</span>;
                                        const away = st.home_clinic !== clinic;
                                        const pt = employmentOn(st, date) === 'parttime';
                                        return (
                                          <span key={id} class={`name ${away ? 'away' : ''} ${pt ? 'pt' : ''} ${st.job_type === 'supervisor' ? 'sup' : ''}`} title={`${st.name}${away ? '（' + CLINIC_NAME[st.home_clinic] + '支援）' : ''}${pt ? '（兼職）' : ''}`}>
                                            {st.short_name}
                                          </span>
                                        );
                                      })}
                                    </td>
                                  );
                                })
                              ),
                            )
                          )}
                          <td class="note" onClick={(e) => openDay(e, date)}>
                            {noteText(parts, full && manual && /休診/.test(manual) ? '' : manual)}
                          </td>
                        </>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {work && (
        <>
          <div class="panel-tabs">
            <button class={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>
              統計
            </button>
            <button class={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>
              檢核 {errCount > 0 && <span class="badge badge-err">{errCount}</span>} {warnCount > 0 && <span class="badge badge-warn">{warnCount}</span>}
            </button>
            <button class={tab === 'snapshots' ? 'active' : ''} onClick={() => setTab('snapshots')}>
              快照
            </button>
            <span class="grow" />
            <span class="muted small" style={{ alignSelf: 'center' }}>
              rev {work.rev}
              {work.updated_at ? ` · ${fmtDateTime(work.updated_at)}` : ''}
              {editor && (
                <label style={{ marginLeft: 12 }}>
                  <input type="checkbox" checked={autoBackup} onChange={(e) => setAutoBackup(e.currentTarget.checked)} /> 儲存時自動備份到 Drive
                </label>
              )}
            </span>
          </div>
          <div class="panel">
            {tab === 'stats' && <StatsPanel staff={staff} stats={stats} firstDate={dates[0]} settings={settings} />}
            {tab === 'issues' &&
              (issues.length === 0 ? (
                <div class="muted small">沒有問題 ✔</div>
              ) : (
                issues.map((i, idx) => (
                  <div
                    key={idx}
                    class="issue"
                    onClick={() => {
                      if (i.date) {
                        setHlDate(i.date);
                        document.getElementById(`row-${i.date}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                      }
                    }}
                  >
                    <span class={`sev ${i.severity}`} />
                    <span>{i.message}</span>
                  </div>
                ))
              ))}
            {tab === 'snapshots' && <SnapshotsPanel schedule={work} staffById={staffById} canEdit={editor && !published} onRestore={(d) => update(() => d)} />}
          </div>
        </>
      )}

      {picker && work && (
        <CellPicker
          anchor={picker.anchor}
          date={picker.date}
          clinic={picker.clinic}
          shift={picker.shift}
          position={picker.position}
          label={picker.label}
          current={work.data.cells[picker.key] ?? []}
          data={work.data}
          byDate={byDate}
          staff={staff}
          timetable={timetable}
          task={taskOf(work.data, picker.key)}
          onTask={(t: TaskType | null) => update((d) => withTask(d, picker.key, t))}
          onChange={(ids) => update((d) => withCell(d, picker.key, ids))}
          onClose={() => setPicker(null)}
        />
      )}
      {dlg?.kind === 'tasks' && work && (
        <Modal
          title="套用任務診預設"
          onClose={() => setDlg(null)}
          width={520}
          footer={
            <>
              <button class="btn" onClick={() => setDlg(null)}>
                取消
              </button>
              <button class="btn" onClick={() => setDlg({ kind: 'clearTasks' })}>
                清除所有任務診
              </button>
              <button
                class="btn btn-primary"
                onClick={() => {
                  const r = applyTaskDefaults(work.data, month, staff, settings, timetable, { overwrite: false, clinics: clinicsShown });
                  update(() => r.data);
                  setDlg(null);
                  setTaskLog(r.log);
                  toast(`已排入 ${r.placed} 格任務診`, 'ok');
                }}
              >
                套用（不覆蓋已有人的格）
              </button>
            </>
          }
        >
          <p class="small">
            依「設定 → 任務診預設」的規則，把下列任務排進{clinicsShown.map((c) => CLINIC_NAME[c]).join('、')}的「行政」格：
          </p>
          <ul class="small" style={{ margin: '0 0 8px 18px' }}>
            {clinicsShown.map((c) =>
              settings.taskRules[c]
                .filter((r) => r.enabled)
                .map((r) => (
                  <li key={r.id}>
                    <span class="swatch" style={{ background: TASK_COLOR[r.task], marginRight: 4 }} />
                    {CLINIC_NAME[c]} {TASK_NAME[r.task]}：{r.weekSplit ? `前 ${r.weekSplit.firstWeeks} 週 ${r.weekSplit.first}、之後 ${r.weekSplit.rest}` : r.assignees.join('／')}，
                    {{ weekly: '每週 1 次', biweekly: '每 2 週 1 次', monthly: '每月 1 次', per_session: '每個符合的診' }[r.frequency]}
                    {r.zhou ? `，限周醫師${r.zhou === 'special' ? '特約' : ''}診` : ''}
                  </li>
                )),
            )}
          </ul>
          <p class="muted small">已有人的行政格不會被覆蓋；排好後每格仍可點開改人或改任務類型。圖例：{TASK_TYPES.map((t) => (
            <span key={t} class="chip" style={{ background: TASK_COLOR[t], marginRight: 4 }}>
              {TASK_SHORT[t]}
            </span>
          ))}</p>
        </Modal>
      )}
      {dlg?.kind === 'clearTasks' && work && (
        <Confirm
          title="清除所有任務診"
          danger
          okText="清除"
          text="會清掉本版所有標記為任務診的行政格（含人員）。"
          onCancel={() => setDlg(null)}
          onOk={() => {
            update((d) => clearAllTasks(d));
            setDlg(null);
          }}
        />
      )}
      {taskLog && (
        <Modal title="任務診套用結果" onClose={() => setTaskLog(null)} width={560}>
          {taskLog.length === 0 ? <p class="small">全部依預設排入，沒有例外。</p> : (
            <ul class="small" style={{ margin: '0 0 0 18px' }}>
              {taskLog.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
        </Modal>
      )}
      {dayMenu && work && (
        <DayMenu
          anchor={dayMenu.anchor}
          date={dayMenu.date}
          clinics={clinicsShown}
          data={work.data}
          staff={staff}
          timetable={timetable}
          canEdit={canEdit}
          onClosed={(clinic, shifts) => update((d) => withClosed(d, dayMenu.date, clinic, shifts))}
          onLock={(staffId, lock: LockValue | null) => update((d) => withLock(d, dayMenu.date, staffId, lock))}
          onNote={(clinic, text) => update((d) => withNote(d, dayMenu.date, clinic, text))}
          onClear={(clinic) => update((d) => clearDay(d, dayMenu.date, clinic))}
          onClose={() => setDayMenu(null)}
        />
      )}

      {dlg?.kind === 'new' && <Prompt title="新版本" label="版本名稱" initial={suggestName()} onCancel={() => setDlg(null)} onOk={(n) => void createVersion(n).then(() => setDlg(null))} />}
      {dlg?.kind === 'copy' && work && <Prompt title="複製為新版本" label="新版本名稱" initial={suggestName()} onCancel={() => setDlg(null)} onOk={(n) => void createVersion(n, work.data).then(() => setDlg(null))} />}
      {dlg?.kind === 'rename' && work && (
        <Prompt
          title="重新命名版本"
          label="版本名稱"
          initial={work.name}
          onCancel={() => setDlg(null)}
          onOk={(n) => {
            if (list.some((x) => x.name === n && x.id !== work.id)) {
              toast('已有同名版本', 'warn');
              return;
            }
            setWork({ ...work, name: n, dirty: true });
            setDlg(null);
          }}
        />
      )}
      {dlg?.kind === 'delete' && work && (
        <Confirm
          title="刪除版本"
          danger
          okText="刪除"
          text={`確定刪除 ${rocMonthLabel(month)}「${work.name}」？${work.is_published ? '\n這是正式版，刪除後員工將看不到本月班表。' : ''}\n雲端快照會一併刪除。`}
          onCancel={() => setDlg(null)}
          onOk={() => {
            const id = work.id;
            setDlg(null);
            setWork(null);
            void removeSchedule(id).then(() => {
              const rest = { ...selMap };
              delete rest[month];
              setSelMap(rest);
              toast('已刪除', 'ok');
            });
          }}
        />
      )}
      {dlg?.kind === 'publish' &&
        work &&
        (() => {
          const hpd = settings.leave.hoursPerDay;
          const rows = publishPreview(work, staff, pubQ.data ?? [], adjQ.data ?? [], settings);
          const negative = rows.some((r) => r.after !== null && r.after < 0);
          return (
            <Modal
              title={`發布 ${rocMonthLabel(month)}「${work.name}」為正式版`}
              onClose={() => setDlg(null)}
              width={640}
              footer={
                <>
                  <button class="btn" onClick={() => setDlg(null)}>
                    取消
                  </button>
                  <button
                    class="btn btn-primary"
                    onClick={() => {
                      setDlg(null);
                      void publishSchedule(work.id).then(() => toast('已發布為正式版，特休已扣除', 'ok'));
                    }}
                  >
                    確認發布
                  </button>
                </>
              }
            >
              <ul class="small" style={{ margin: '0 0 8px 18px' }}>
                <li>員工登入後看到的就是這一版。</li>
                <li>此版鎖定為唯讀；要修改請先「撤回發布」。同月只能有一版正式版。</li>
                <li>下列特休會從各人餘額扣除（撤回發布會自動加回）：</li>
              </ul>
              {rows.length === 0 ? (
                <p class="small muted">本版沒有正職特休，不影響特休餘額。</p>
              ) : (
                <table class="list ledger small">
                  <thead>
                    <tr>
                      <th>人員</th>
                      <th>特休日期</th>
                      <th class="num">扣除</th>
                      <th>餘額變化</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}>
                        <td>{r.staff.short_name}</td>
                        <td>
                          {r.deductions
                            .map((d) => {
                              const { month: m, day } = parseDateKey(d.date);
                              return `${m}/${day}${d.shift ? `(${SHIFT_SHORT[d.shift]})` : ''}`;
                            })
                            .join('、')}
                        </td>
                        <td class="num minus">−{fmtHours(r.hours, hpd)}</td>
                        <td>
                          {r.before === null ? (
                            <span class="muted">無額度可扣（未填到職日或未滿 6 個月）</span>
                          ) : (
                            <>
                              {fmtHours(r.before, hpd)} → <strong class={r.after! < 0 ? 'neg' : ''}>{fmtHours(r.after!, hpd)}</strong>
                              {r.period && <span class="muted">（本期至 {rocDate(r.period.to)}）</span>}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {negative && <p class="small neg">有人餘額會變成負數。仍可發布，但建議先到「人員」頁的特休帳確認或調整。</p>}
            </Modal>
          );
        })()}
      {dlg?.kind === 'unpublish' && work && (
        <Confirm
          title="撤回發布"
          okText="撤回發布"
          text={`撤回後員工看不到 ${rocMonthLabel(month)} 的正式版，本版已扣的特休會自動加回餘額。\n版本回到可編輯；修改後可再發布，或改發布另一個版本。`}
          onCancel={() => setDlg(null)}
          onOk={() => {
            setDlg(null);
            void unpublishSchedule(work.id).then(() => toast('已撤回發布，特休已加回', 'ok'));
          }}
        />
      )}
      {dlg?.kind === 'discard' && work && (
        <Confirm
          title="捨棄本機修改"
          danger
          okText="捨棄並改用雲端版"
          text="你在這台裝置的未儲存修改會被丟棄，改為載入雲端最新版本。"
          onCancel={() => setDlg(null)}
          onOk={() => {
            setDlg(null);
            void discardLocal(work.id).then(() => toast('已改用雲端版本', 'ok'));
          }}
        />
      )}
    </div>
  );
}

// 供其他頁使用：建立時套用固定休診
export { applyWeeklyClosures };
