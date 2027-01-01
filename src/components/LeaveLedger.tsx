import { useMemo, useState } from 'preact/hooks';
import type { LeaveAdjustment, Profile, Schedule, Staff } from '../lib/types';
import { SHIFT_SHORT } from '../lib/types';
import type { AppSettings } from '../lib/settings';
import { buildLedger, fmtHours, rocDate, type LeaveLedger, type LeavePeriod, type PeriodSummary } from '../lib/leave';
import { employmentOn } from '../lib/schedule';
import { Confirm, Modal } from './ui';
import { removeLeaveAdjustment, saveLeaveAdjustment } from '../lib/sync';
import { toast } from '../lib/store';
import { isEditor, isOwner } from '../lib/auth';
import { fmtDateTime, nowIso, parseDateKey, rocMonthLabel, todayKey } from '../lib/dates';

export function periodLabel(p: LeavePeriod): string {
  return p.index === 0 ? '滿 6 個月' : `滿 ${p.index} 年`;
}

/** 人員頁表格用的一行摘要 */
export function LeaveSummary(p: { ledger: LeaveLedger | null; staff: Staff; settings: AppSettings }) {
  const hpd = p.settings.leave.hoursPerDay;
  if (!p.ledger) {
    if (!p.staff.hire_date) return <span style={{ color: 'var(--warn)' }}>未填到職日</span>;
    if (employmentOn(p.staff, todayKey()) === 'parttime') return <span class="muted small">兼職另計</span>;
    return <span class="muted small">—</span>;
  }
  const cur = p.ledger.current;
  if (!cur) {
    return (
      <span class="muted small">
        未滿 6 個月（{rocDate(p.ledger.firstFrom)} 起 {p.ledger.next.days} 天）
      </span>
    );
  }
  return (
    <span>
      <strong class={cur.balanceHours < 0 ? 'neg' : ''}>{fmtHours(cur.balanceHours, hpd)}</strong>
      <span class="muted small"> 至 {rocDate(cur.period.to)}</span>
    </span>
  );
}

interface ModalProps {
  staff: Staff;
  schedules: Schedule[];
  adjustments: LeaveAdjustment[];
  settings: AppSettings;
  profile: Profile | null;
  onClose: () => void;
}

/** 特休帳明細＋院長／主管強制設定剩餘 */
export function LeaveLedgerModal(p: ModalProps) {
  const hpd = p.settings.leave.hoursPerDay;
  const editor = isEditor(p.profile);
  const owner = isOwner(p.profile);
  const today = todayKey();
  const led = useMemo(() => buildLedger(p.staff, p.schedules, p.adjustments, p.settings, today), [p.staff, p.schedules, p.adjustments, p.settings, today]);
  const cur = led?.current ?? null;

  const [days, setDays] = useState<string>('');
  const [hours, setHours] = useState<string>('');
  const [reason, setReason] = useState('');
  const [del, setDel] = useState<LeaveAdjustment | null>(null);

  const target = days === '' && hours === '' ? null : (Number(days) || 0) * hpd + (Number(hours) || 0);
  const delta = cur && target !== null ? Math.round((target - cur.balanceHours) * 100) / 100 : null;

  const saveAdj = async () => {
    if (!cur || target === null || delta === null) return;
    if (!reason.trim()) {
      toast('請填寫調整原因（會留在紀錄裡）', 'warn');
      return;
    }
    if (delta === 0) {
      toast('設定值與目前餘額相同，不需調整', 'info');
      return;
    }
    // 生效日＝今天（落在本期）；若今天不在本期（理論上不會）就用本期起日
    const eff = today >= cur.period.from && today <= cur.period.to ? today : cur.period.from;
    await saveLeaveAdjustment({
      id: crypto.randomUUID(),
      staff_id: p.staff.id,
      effective_date: eff,
      hours: delta,
      result_hours: target,
      reason: reason.trim(),
      created_by: p.profile?.id ?? null,
      created_by_name: p.profile?.display_name ?? null,
      created_at: nowIso(),
    });
    toast(`已將 ${p.staff.short_name} 的剩餘特休設為 ${fmtHours(target, hpd)}`, 'ok');
    setDays('');
    setHours('');
    setReason('');
  };

  const md = (date: string) => {
    const { month, day } = parseDateKey(date);
    return `${month}/${day}`;
  };

  const rows = (s: PeriodSummary) => {
    type Row = { date: string; order: number; item: string; hours: number; adj?: LeaveAdjustment };
    const list: Row[] = [{ date: s.period.from, order: 0, item: `法定額度（${periodLabel(s.period)}，${s.period.days} 天）`, hours: s.entitlementHours }];
    for (const d of s.deductions) list.push({ date: d.date, order: 1, item: `${rocMonthLabel(d.yearMonth)}班表「${d.scheduleName}」 特休${d.shift ? `(${SHIFT_SHORT[d.shift]})` : ''}`, hours: -d.hours });
    for (const a of s.adjustments) list.push({ date: a.effective_date, order: 2, item: `手動調整：${a.reason || '（無原因）'}`, hours: a.hours, adj: a });
    return list.sort((x, y) => x.date.localeCompare(y.date) || x.order - y.order);
  };

  return (
    <Modal title={`特休帳：${p.staff.name}`} onClose={p.onClose} width={720}>
      {!led ? (
        <p class="small">
          {!p.staff.hire_date ? '尚未填到職日，無法計算。請先在「編輯」填到職日。' : '兼職身分：特休依實際工時另計，尚未建帳（公式日後再建）。'}
        </p>
      ) : (
        <>
          <p class="small" style={{ marginTop: 0 }}>
            到職日 {rocDate(led.hire)}。週年制：滿 6 個月 3 天、滿 1 年 7、2 年 10、3–4 年 14、5–9 年 15、10 年起每年 +1（上限 30）。一天 {hpd} 小時、半天 {p.settings.leave.halfDayHours} 小時；到期未休自動歸零（薪資另結）。
          </p>
          {!cur ? (
            <div class="card">
              <strong>尚未滿 6 個月</strong>
              <div class="small">第一期 {rocDate(led.next.from)}～{rocDate(led.next.to)}：{led.next.days} 天（{led.next.days * hpd} 小時）。</div>
            </div>
          ) : (
            <>
              <div class="card" style={{ padding: '8px 10px' }}>
                <div class="row" style={{ marginBottom: 4 }}>
                  <strong>
                    本期 {rocDate(cur.period.from)}～{rocDate(cur.period.to)}（{periodLabel(cur.period)}）
                  </strong>
                  <span class="grow" />
                  <span>
                    剩餘 <strong class={cur.balanceHours < 0 ? 'neg' : ''} style={{ fontSize: 16 }}>{fmtHours(cur.balanceHours, hpd)}</strong>
                    <span class="muted small">（{cur.balanceHours} 小時，截至今天 {rocDate(today)}）</span>
                  </span>
                </div>
                <table class="list ledger small">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>項目</th>
                      <th class="num">增減</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows(cur).map((r, i) => (
                      <tr key={i}>
                        <td>{md(r.date)}</td>
                        <td>
                          {r.item}
                          {r.adj && (
                            <span class="muted">
                              {' '}
                              — {r.adj.created_by_name ?? ''} {fmtDateTime(r.adj.created_at)}
                              {r.adj.result_hours != null ? `，設為 ${fmtHours(r.adj.result_hours, hpd)}` : ''}
                            </span>
                          )}
                        </td>
                        <td class={`num ${r.hours >= 0 ? 'plus' : 'minus'}`}>
                          {r.hours >= 0 ? '+' : '−'}
                          {fmtHours(Math.abs(r.hours), hpd)}
                        </td>
                        <td>
                          {r.adj && owner && (
                            <button class="btn-icon" title="刪除這筆調整" onClick={() => setDel(r.adj!)}>
                              ✕
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    <tr class="avg">
                      <td />
                      <td>剩餘</td>
                      <td class={`num ${cur.balanceHours < 0 ? 'neg' : ''}`}>{fmtHours(cur.balanceHours, hpd)}</td>
                      <td />
                    </tr>
                  </tbody>
                </table>
                <div class="muted small" style={{ marginTop: 4 }}>
                  扣除只算「已發布」的正式版班表；撤回發布會自動加回。
                </div>
              </div>

              {editor && (
                <div class="card" style={{ padding: '8px 10px' }}>
                  <strong class="small">強制設定目前剩餘（院長／主管）</strong>
                  <div class="row" style={{ marginTop: 6, alignItems: 'flex-end' }}>
                    <label class="field" style={{ width: 90 }}>
                      <span>天</span>
                      <input type="number" min={-30} max={60} step={1} value={days} placeholder={String(Math.floor(Math.abs(cur.balanceHours) / hpd))} onInput={(e) => setDays(e.currentTarget.value)} />
                    </label>
                    <label class="field" style={{ width: 90 }}>
                      <span>小時</span>
                      <input type="number" min={0} max={hpd - 0.5} step={0.5} value={hours} placeholder="0" onInput={(e) => setHours(e.currentTarget.value)} />
                    </label>
                    <label class="field grow">
                      <span>原因（必填，例：上線前已休 2 天、年資補計）</span>
                      <input value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
                    </label>
                    <button class="btn btn-primary" disabled={target === null || !reason.trim()} onClick={() => void saveAdj()}>
                      儲存
                    </button>
                  </div>
                  <div class="muted small" style={{ marginTop: 4 }}>
                    {target === null ? `輸入新的剩餘值；系統會記錄與目前 ${fmtHours(cur.balanceHours, hpd)} 的差額。` : delta === 0 ? '與目前餘額相同。' : `將記錄一筆調整：${delta! > 0 ? '+' : '−'}${fmtHours(Math.abs(delta!), hpd)}，調整後剩餘 ${fmtHours(target, hpd)}。`}
                  </div>
                </div>
              )}
            </>
          )}

          {led.prev && (
            <div class="small muted" style={{ marginTop: 6 }}>
              上期 {rocDate(led.prev.period.from)}～{rocDate(led.prev.period.to)}：法定 {led.prev.period.days} 天，已休 {fmtHours(led.prev.usedHours, hpd)}
              {led.prev.adjustedHours ? `，調整 ${led.prev.adjustedHours > 0 ? '+' : ''}${led.prev.adjustedHours} 小時` : ''}，到期結餘 <strong>{fmtHours(led.prev.balanceHours, hpd)}</strong>（已歸零，薪資另結）。
            </div>
          )}
          {cur && (
            <div class="small muted" style={{ marginTop: 4 }}>
              下期 {rocDate(led.next.from)} 起：{led.next.days} 天（{led.next.days * hpd} 小時），到期日 {rocDate(led.next.to)}。
            </div>
          )}
        </>
      )}
      {del && (
        <Confirm
          title="刪除調整紀錄"
          danger
          okText="刪除"
          text={`刪除這筆 ${del.hours > 0 ? '+' : ''}${del.hours} 小時的調整（${del.reason}）？餘額會跟著回復。`}
          onCancel={() => setDel(null)}
          onOk={() => {
            void removeLeaveAdjustment(del.id).then(() => toast('已刪除', 'ok'));
            setDel(null);
          }}
        />
      )}
    </Modal>
  );
}
