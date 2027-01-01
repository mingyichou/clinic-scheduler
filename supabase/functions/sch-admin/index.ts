// Supabase Edge Function：帳號管理（只有院長 owner 可呼叫）
// 部署：npx supabase functions deploy sch-admin --project-ref svlwvwlpaqlihlbcfrht
import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const EMAIL_DOMAIN = 'staff.zefeng.local';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

type Body = {
  action: 'list' | 'create' | 'update' | 'delete';
  id?: string;
  username?: string;
  password?: string;
  display_name?: string;
  role?: 'owner' | 'manager' | 'staff';
  home_clinic?: 'ZF' | 'ZP' | null;
  editable_clinics?: string[];
  staff_id?: string | null;
  is_active?: boolean;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ error: '未登入' }, 401);

  const caller = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userErr } = await caller.auth.getUser();
  if (userErr || !userData?.user) return json({ error: '登入已失效' }, 401);

  const { data: me } = await caller.from('sch_profiles').select('role,is_active').eq('id', userData.user.id).maybeSingle();
  if (!me || me.role !== 'owner' || !me.is_active) return json({ error: '只有院長可以管理帳號' }, 403);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return json({ error: 'bad json' }, 400);
  }

  try {
    switch (body.action) {
      case 'list': {
        const { data, error } = await admin.from('sch_profiles').select('*').order('created_at');
        if (error) throw error;
        return json({ profiles: data });
      }
      case 'create': {
        const username = (body.username ?? '').trim().toLowerCase();
        if (!/^[a-z0-9_.-]{2,32}$/.test(username)) return json({ error: '帳號只能用英數字、底線、點、減號（2–32 字）' }, 400);
        if (!body.password || body.password.length < 6) return json({ error: '密碼至少 6 碼' }, 400);
        if (!body.display_name) return json({ error: '請填顯示名稱' }, 400);
        if (!body.role) return json({ error: '請選身分' }, 400);
        const { data: created, error: cErr } = await admin.auth.admin.createUser({
          email: `${username}@${EMAIL_DOMAIN}`,
          password: body.password,
          email_confirm: true,
          user_metadata: { username, display_name: body.display_name },
        });
        if (cErr) throw cErr;
        const uid = created.user!.id;
        const { error: pErr } = await admin.from('sch_profiles').insert({
          id: uid,
          username,
          display_name: body.display_name,
          role: body.role,
          home_clinic: body.home_clinic ?? null,
          editable_clinics: body.editable_clinics ?? (body.role === 'owner' ? ['ZF', 'ZP'] : []),
          staff_id: body.staff_id ?? null,
          is_active: body.is_active ?? true,
        });
        if (pErr) {
          await admin.auth.admin.deleteUser(uid);
          throw pErr;
        }
        return json({ ok: true, id: uid });
      }
      case 'update': {
        if (!body.id) return json({ error: 'missing id' }, 400);
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        for (const k of ['display_name', 'role', 'home_clinic', 'editable_clinics', 'staff_id', 'is_active'] as const) {
          if (body[k] !== undefined) patch[k] = body[k];
        }
        if (body.username !== undefined) {
          const username = body.username.trim().toLowerCase();
          if (!/^[a-z0-9_.-]{2,32}$/.test(username)) return json({ error: '帳號格式不正確' }, 400);
          patch.username = username;
          const { error } = await admin.auth.admin.updateUserById(body.id, { email: `${username}@${EMAIL_DOMAIN}`, email_confirm: true });
          if (error) throw error;
        }
        if (body.password) {
          if (body.password.length < 6) return json({ error: '密碼至少 6 碼' }, 400);
          const { error } = await admin.auth.admin.updateUserById(body.id, { password: body.password });
          if (error) throw error;
        }
        const { error: uErr } = await admin.from('sch_profiles').update(patch).eq('id', body.id);
        if (uErr) throw uErr;
        return json({ ok: true });
      }
      case 'delete': {
        if (!body.id) return json({ error: 'missing id' }, 400);
        if (body.id === userData.user.id) return json({ error: '不能刪除自己' }, 400);
        const { error } = await admin.auth.admin.deleteUser(body.id);
        if (error) throw error;
        await admin.from('sch_profiles').delete().eq('id', body.id);
        return json({ ok: true });
      }
      default:
        return json({ error: 'unknown action' }, 400);
    }
  } catch (e) {
    const msg = (e as { message?: string })?.message ?? String(e);
    const friendly = /already registered|already been registered|duplicate key/i.test(msg) ? '帳號已存在' : msg;
    return json({ error: friendly }, 400);
  }
});
