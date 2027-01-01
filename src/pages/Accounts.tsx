import { useEffect, useState } from 'preact/hooks';
import { db } from '../lib/db';
import { useLive } from '../lib/hooks';
import { auth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { toast, useStore } from '../lib/store';
import type { Clinic, Profile, Role } from '../lib/types';
import { CLINICS, CLINIC_NAME, ROLE_NAME } from '../lib/types';
import { Confirm, Modal } from '../components/ui';

type AdminBody = Record<string, unknown> & { action: 'list' | 'create' | 'update' | 'delete' };

async function callAdmin<T = unknown>(body: AdminBody): Promise<T> {
  if (!supabase) throw new Error('未設定 Supabase');
  const { data, error } = await supabase.functions.invoke('sch-admin', { body });
  if (error) {
    let msg = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const j = await ctx.json();
        if (j?.error) msg = j.error;
      } catch {
        /* ignore */
      }
    }
    if (/Failed to send|not found|404/i.test(msg)) msg = 'Edge Function sch-admin 尚未部署或無法連線（見 docs/部署.md）';
    throw new Error(msg);
  }
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
  return data as T;
}

interface FormState {
  id?: string;
  username: string;
  password: string;
  display_name: string;
  role: Role;
  home_clinic: Clinic | '';
  editable_clinics: Clinic[];
  staff_id: string;
  is_active: boolean;
}

export function AccountsPage() {
  const a = useStore(auth);
  const staffQ = useLive(() => db.staff.toArray(), []);
  const [rows, setRows] = useState<Profile[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState | null>(null);
  const [del, setDel] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    setErr(null);
    try {
      if (a.demo) {
        setRows([]);
        setErr('離線預覽模式無法管理帳號。');
      } else {
        const r = await callAdmin<{ profiles: Profile[] }>({ action: 'list' });
        setRows(r.profiles);
        await db.profiles.clear();
        await db.profiles.bulkPut(r.profiles);
      }
    } catch (e) {
      setErr((e as Error).message);
      setRows(await db.profiles.toArray());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const staff = (staffQ.data ?? []).filter((s) => s.is_active).sort((x, y) => x.home_clinic.localeCompare(y.home_clinic) || x.sort_order - y.sort_order);

  const openNew = () => setForm({ username: '', password: '', display_name: '', role: 'staff', home_clinic: 'ZF', editable_clinics: [], staff_id: '', is_active: true });
  const openEdit = (p: Profile) =>
    setForm({ id: p.id, username: p.username, password: '', display_name: p.display_name, role: p.role, home_clinic: p.home_clinic ?? '', editable_clinics: p.editable_clinics ?? [], staff_id: p.staff_id ?? '', is_active: p.is_active });

  const submit = async () => {
    if (!form) return;
    setBusy(true);
    try {
      const body: AdminBody = {
        action: form.id ? 'update' : 'create',
        id: form.id,
        username: form.username.trim().toLowerCase(),
        display_name: form.display_name.trim(),
        role: form.role,
        home_clinic: form.home_clinic || null,
        editable_clinics: form.role === 'owner' ? ['ZF', 'ZP'] : form.role === 'manager' ? form.editable_clinics : [],
        staff_id: form.staff_id || null,
        is_active: form.is_active,
      };
      if (form.password) body.password = form.password;
      if (!form.id && !form.password) throw new Error('新帳號請設定密碼');
      await callAdmin(body);
      toast(form.id ? '已更新' : '已建立帳號', 'ok');
      setForm(null);
      await load();
    } catch (e) {
      toast((e as Error).message, 'error', 7000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="page-narrow">
      <div class="card">
        <div class="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>帳號管理</h2>
          <span class="grow" />
          <button class="btn" onClick={() => void load()} disabled={loading}>
            重新整理
          </button>
          <button class="btn btn-primary" onClick={openNew} disabled={a.demo}>
            ＋ 新增帳號
          </button>
        </div>
        {err && <div class="banner banner-warn small">{err}</div>}
        <table class="list">
          <thead>
            <tr>
              <th>帳號</th>
              <th>名稱</th>
              <th>身分</th>
              <th>所屬院</th>
              <th>可編輯</th>
              <th>對應人員</th>
              <th>狀態</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} style={!p.is_active ? { opacity: 0.5 } : undefined}>
                <td>
                  <code>{p.username}</code>
                </td>
                <td>{p.display_name}</td>
                <td>{ROLE_NAME[p.role]}</td>
                <td>{p.home_clinic ? CLINIC_NAME[p.home_clinic] : ''}</td>
                <td>{(p.role === 'owner' ? CLINICS : p.editable_clinics ?? []).map((c) => CLINIC_NAME[c]).join('、')}</td>
                <td>{staff.find((s) => s.id === p.staff_id)?.name ?? ''}</td>
                <td>{p.is_active ? '啟用' : '停用'}</td>
                <td class="row" style={{ flexWrap: 'nowrap' }}>
                  <button class="btn btn-sm" onClick={() => openEdit(p)} disabled={a.demo}>
                    編輯
                  </button>
                  {p.id !== a.profile?.id && (
                    <button class="btn btn-sm" onClick={() => setDel(p)} disabled={a.demo}>
                      刪除
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && !loading && (
              <tr>
                <td colSpan={8} class="muted">
                  沒有資料
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p class="muted small" style={{ marginTop: 10 }}>
          帳號用英數字；不需 email。員工帳號請對應到「人員」，登入後才會在班表中標示自己的班。主管的「可編輯院所」決定能改哪一院的班表。
        </p>
      </div>

      {form && (
        <Modal
          title={form.id ? '編輯帳號' : '新增帳號'}
          onClose={() => setForm(null)}
          width={520}
          footer={
            <>
              <button class="btn" onClick={() => setForm(null)}>
                取消
              </button>
              <button class="btn btn-primary" disabled={busy} onClick={() => void submit()}>
                {busy ? '處理中…' : '儲存'}
              </button>
            </>
          }
        >
          <div class="field-row">
            <label class="field">
              <span>帳號</span>
              <input value={form.username} onInput={(e) => setForm({ ...form, username: e.currentTarget.value })} autocomplete="off" />
            </label>
            <label class="field">
              <span>{form.id ? '重設密碼（留空不改）' : '密碼（至少 6 碼）'}</span>
              <input type="password" value={form.password} onInput={(e) => setForm({ ...form, password: e.currentTarget.value })} autocomplete="new-password" />
            </label>
            <label class="field">
              <span>顯示名稱</span>
              <input value={form.display_name} onInput={(e) => setForm({ ...form, display_name: e.currentTarget.value })} />
            </label>
            <label class="field">
              <span>身分</span>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.currentTarget.value as Role })}>
                {(Object.keys(ROLE_NAME) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_NAME[r]}
                  </option>
                ))}
              </select>
            </label>
            <label class="field">
              <span>所屬院</span>
              <select value={form.home_clinic} onChange={(e) => setForm({ ...form, home_clinic: e.currentTarget.value as Clinic | '' })}>
                <option value="">—</option>
                {CLINICS.map((c) => (
                  <option key={c} value={c}>
                    {CLINIC_NAME[c]}
                  </option>
                ))}
              </select>
            </label>
            <label class="field">
              <span>對應人員</span>
              <select value={form.staff_id} onChange={(e) => setForm({ ...form, staff_id: e.currentTarget.value })}>
                <option value="">—</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}（{CLINIC_NAME[s.home_clinic]}）
                  </option>
                ))}
              </select>
            </label>
          </div>
          {form.role === 'manager' && (
            <div class="field">
              <span>可編輯班表的院所</span>
              <div class="checks">
                {CLINICS.map((c) => (
                  <label key={c}>
                    <input
                      type="checkbox"
                      checked={form.editable_clinics.includes(c)}
                      onChange={(e) => setForm({ ...form, editable_clinics: e.currentTarget.checked ? [...form.editable_clinics, c] : form.editable_clinics.filter((x) => x !== c) })}
                    />
                    {CLINIC_NAME[c]}
                  </label>
                ))}
              </div>
            </div>
          )}
          <label class="checks">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.currentTarget.checked })} /> 啟用
          </label>
        </Modal>
      )}
      {del && (
        <Confirm
          title="刪除帳號"
          danger
          okText="刪除"
          text={`確定刪除帳號 ${del.username}（${del.display_name}）？此人將無法登入。`}
          onCancel={() => setDel(null)}
          onOk={() => {
            void callAdmin({ action: 'delete', id: del.id })
              .then(() => {
                toast('已刪除', 'ok');
                void load();
              })
              .catch((e) => toast((e as Error).message, 'error'));
            setDel(null);
          }}
        />
      )}
    </div>
  );
}
