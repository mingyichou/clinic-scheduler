import { createStore } from './store';
import type { Clinic, Profile } from './types';
import { supabase, usernameToEmail, isNetworkError, hasSupabase } from './supabase';
import { db } from './db';
import { demoStaff, demoTaskRules } from './seed';
import { defaultTimetable } from './timetable';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from './settings';

export interface AuthState {
  status: 'loading' | 'anon' | 'authed';
  profile: Profile | null;
  offline: boolean; // 以本機快取登入（未向伺服器驗證）
  demo: boolean;
  error: string | null;
}

export const auth = createStore<AuthState>({ status: 'loading', profile: null, offline: false, demo: false, error: null });

const PROFILE_KEY = 'sch.profile';
const DEMO_KEY = 'sch.demo';

function cacheProfile(p: Profile | null) {
  if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  else localStorage.removeItem(PROFILE_KEY);
}
function cachedProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

export function isDemo(): boolean {
  return localStorage.getItem(DEMO_KEY) === '1';
}

async function fetchProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase!.from('sch_profiles').select('*').eq('id', userId).maybeSingle();
  if (error) throw error;
  return (data as Profile | null) ?? null;
}

export async function initAuth(): Promise<void> {
  if (isDemo()) {
    await seedDemoData();
    auth.set({ status: 'authed', demo: true, offline: true, profile: demoProfile(), error: null });
    return;
  }
  if (!supabase) {
    auth.set({ status: 'anon', profile: null, error: '尚未設定 Supabase 連線（VITE_SUPABASE_URL / VITE_SUPABASE_KEY）' });
    return;
  }
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      cacheProfile(null);
      auth.set({ status: 'anon', profile: null, offline: false });
    }
  });
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session) {
      try {
        const p = await fetchProfile(session.user.id);
        if (!p || !p.is_active) {
          await supabase.auth.signOut();
          auth.set({ status: 'anon', profile: null, error: '此帳號尚未建檔或已停用，請洽院長' });
          return;
        }
        cacheProfile(p);
        auth.set({ status: 'authed', profile: p, offline: false, demo: false, error: null });
        return;
      } catch (e) {
        if (isNetworkError(e)) {
          const p = cachedProfile();
          if (p) {
            auth.set({ status: 'authed', profile: p, offline: true, demo: false, error: null });
            return;
          }
        }
        throw e;
      }
    }
    const cached = cachedProfile();
    if (cached && !navigator.onLine) {
      auth.set({ status: 'authed', profile: cached, offline: true, demo: false, error: null });
      return;
    }
    auth.set({ status: 'anon', profile: null, offline: false, demo: false, error: null });
  } catch (e) {
    const cached = cachedProfile();
    if (cached) {
      auth.set({ status: 'authed', profile: cached, offline: true, demo: false, error: null });
      return;
    }
    auth.set({ status: 'anon', profile: null, error: (e as Error).message });
  }
}

/** 回傳錯誤訊息；null 表示成功 */
export async function login(username: string, password: string): Promise<string | null> {
  if (!supabase) return '尚未設定 Supabase 連線';
  if (!navigator.onLine) {
    const cached = cachedProfile();
    if (cached && cached.username === username.trim().toLowerCase()) {
      auth.set({ status: 'authed', profile: cached, offline: true, demo: false, error: null });
      return null;
    }
    return '目前離線，且本機沒有此帳號的快取，無法登入';
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email: usernameToEmail(username), password });
  if (error) {
    if (/Invalid login credentials/i.test(error.message)) return '帳號或密碼錯誤';
    if (isNetworkError(error)) return '連不上伺服器，請檢查網路';
    return error.message;
  }
  try {
    const p = await fetchProfile(data.user.id);
    if (!p || !p.is_active) {
      await supabase.auth.signOut();
      return '此帳號尚未建檔或已停用，請洽院長';
    }
    cacheProfile(p);
    auth.set({ status: 'authed', profile: p, offline: false, demo: false, error: null });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export async function logout(): Promise<void> {
  if (isDemo()) {
    localStorage.removeItem(DEMO_KEY);
    auth.set({ status: 'anon', profile: null, demo: false, offline: false });
    return;
  }
  cacheProfile(null);
  try {
    await supabase?.auth.signOut();
  } catch {
    /* ignore */
  }
  auth.set({ status: 'anon', profile: null, offline: false, demo: false });
}

export async function refreshProfile(): Promise<void> {
  const s = auth.get();
  if (!supabase || !s.profile || s.demo) return;
  try {
    const p = await fetchProfile(s.profile.id);
    if (p) {
      cacheProfile(p);
      auth.set({ profile: p, offline: false });
    }
  } catch {
    /* offline */
  }
}

// ---------- 權限 ----------
export function isOwner(p: Profile | null): boolean {
  return p?.role === 'owner';
}
export function isEditor(p: Profile | null): boolean {
  return p?.role === 'owner' || p?.role === 'manager';
}
export function canEditClinic(p: Profile | null, clinic: Clinic): boolean {
  if (!p) return false;
  if (p.role === 'owner') return true;
  if (p.role === 'manager') return (p.editable_clinics ?? []).includes(clinic);
  return false;
}

// ---------- 離線預覽（示範）模式 ----------
function demoProfile(): Profile {
  return { id: 'demo', username: 'demo', display_name: '離線預覽', role: 'owner', home_clinic: 'ZF', editable_clinics: ['ZF', 'ZP'], staff_id: null, is_active: true };
}

export async function seedDemoData(): Promise<void> {
  if ((await db.staff.count()) === 0) await db.staff.bulkPut(demoStaff());
  if ((await db.timetables.count()) === 0) await db.timetables.put(defaultTimetable());
  if (!(await db.settings.get(SETTINGS_KEY))) await db.settings.put({ key: SETTINGS_KEY, value: { ...DEFAULT_SETTINGS, taskRules: demoTaskRules() } });
}

export async function startDemo(): Promise<void> {
  localStorage.setItem(DEMO_KEY, '1');
  await seedDemoData();
  auth.set({ status: 'authed', demo: true, offline: true, profile: demoProfile(), error: null });
}

export { hasSupabase };
