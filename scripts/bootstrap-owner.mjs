#!/usr/bin/env node
// 建立第一個院長帳號（之後的帳號請在 App「帳號管理」頁建立）。
// 用法：
//   node scripts/bootstrap-owner.mjs --username admin --password 你的密碼 --name 院長
// 金鑰來源（擇一）：
//   環境變數 SUPABASE_URL / SUPABASE_SECRET_KEY
//   或 --secrets "路徑\secrets.toml"（讀 [supabase] url / secret_key；預設讀盤點系統的 secrets.toml）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
    return acc;
  }, []),
);

const DEFAULT_SECRETS = path.join(
  os.homedir(),
  '我的雲端硬碟',
  'AI agent知識庫',
  '程式碼',
  'tcm-inventory',
  '.streamlit',
  'secrets.toml',
);

function readSecrets(file) {
  const text = fs.readFileSync(file, 'utf8');
  const section = text.split(/\n\[/).find((s) => s.replace(/^\[/, '').startsWith('supabase]'));
  if (!section) throw new Error('secrets.toml 找不到 [supabase] 區段');
  const get = (k) => {
    const m = section.match(new RegExp(`^\\s*${k}\\s*=\\s*"([^"]+)"`, 'm'));
    return m ? m[1] : undefined;
  };
  return { url: get('url'), secret: get('secret_key') ?? get('service_role_key') };
}

let url = process.env.SUPABASE_URL;
let secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) {
  const file = args.secrets ?? DEFAULT_SECRETS;
  if (!fs.existsSync(file)) {
    console.error(`找不到金鑰：請設定環境變數 SUPABASE_URL / SUPABASE_SECRET_KEY，或用 --secrets 指定 secrets.toml（預設 ${file}）`);
    process.exit(1);
  }
  const s = readSecrets(file);
  url = url ?? s.url;
  secret = secret ?? s.secret;
}

const username = (args.username ?? '').trim().toLowerCase();
const password = args.password ?? '';
const displayName = args.name ?? '院長';
if (!/^[a-z0-9_.-]{2,32}$/.test(username)) {
  console.error('請用 --username 指定帳號（英數字、底線、點、減號，2–32 字）');
  process.exit(1);
}
if (password.length < 6) {
  console.error('請用 --password 指定至少 6 碼的密碼');
  process.exit(1);
}

const headers = { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
const email = `${username}@staff.zefeng.local`;

async function main() {
  // 1) 建 Auth 使用者（若已存在則找出來）
  let uid;
  let res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { username, display_name: displayName } }),
  });
  let body = await res.json();
  if (res.ok) {
    uid = body.id;
    console.log(`已建立登入帳號 ${username}`);
  } else if (/already|exists|registered/i.test(JSON.stringify(body))) {
    const list = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1000`, { headers }).then((r) => r.json());
    const found = (list.users ?? []).find((u) => u.email === email);
    if (!found) throw new Error('帳號已存在但查不到，請到 Supabase Dashboard 檢查');
    uid = found.id;
    // 更新密碼
    const up = await fetch(`${url}/auth/v1/admin/users/${uid}`, { method: 'PUT', headers, body: JSON.stringify({ password }) });
    if (!up.ok) throw new Error(`更新密碼失敗：${await up.text()}`);
    console.log(`帳號 ${username} 已存在，已更新密碼`);
  } else {
    throw new Error(`建立帳號失敗：${JSON.stringify(body)}`);
  }

  // 2) 寫入 sch_profiles（upsert）
  res = await fetch(`${url}/rest/v1/sch_profiles?on_conflict=id`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      id: uid,
      username,
      display_name: displayName,
      role: 'owner',
      home_clinic: 'ZF',
      editable_clinics: ['ZF', 'ZP'],
      is_active: true,
    }),
  });
  if (!res.ok) throw new Error(`寫入 sch_profiles 失敗（是否已執行 001_init.sql？）：${await res.text()}`);
  console.log(`院長帳號就緒：${username}（角色 owner，可編兩院）`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
