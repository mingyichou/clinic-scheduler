-- 澤豐/澤沛 診所助理排班系統 — 初始 schema（在 Supabase SQL Editor 執行）
-- 所有資料表以 sch_ 前綴，與盤點系統共用同一個 Supabase 專案。

create extension if not exists pgcrypto;

-- ---------- 帳號檔 ----------
create table if not exists public.sch_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  role text not null check (role in ('owner','manager','staff')),
  home_clinic text check (home_clinic in ('ZF','ZP')),
  editable_clinics text[] not null default '{}',
  staff_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 人員 ----------
create table if not exists public.sch_staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  short_name text not null,
  home_clinic text not null check (home_clinic in ('ZF','ZP')),
  job_type text not null check (job_type in ('nurse','assistant','supervisor')),
  employment jsonb not null default '[]'::jsonb,
  hire_date date,
  leave_date date,
  can_cross_clinic boolean not null default false,
  auto_schedule boolean not null default true,
  parttime_ideal_sessions int,
  training_from date,
  training_to date,
  color text not null default '#FFCCFF',
  is_active boolean not null default true,
  sort_order int not null default 0,
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- ---------- 門診時間表 ----------
create table if not exists public.sch_timetables (
  id uuid primary key default gen_random_uuid(),
  effective_from date not null,
  doctors jsonb not null default '[]'::jsonb,
  sessions jsonb not null default '{}'::jsonb,
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- ---------- 班表與快照 ----------
create table if not exists public.sch_schedules (
  id uuid primary key default gen_random_uuid(),
  year_month text not null,
  name text not null,
  data jsonb not null,
  rev int not null default 1,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (year_month, name)
);
create index if not exists sch_schedules_ym on public.sch_schedules (year_month);

create table if not exists public.sch_schedule_snapshots (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.sch_schedules(id) on delete cascade,
  rev int not null,
  data jsonb not null,
  saved_at timestamptz not null default now(),
  saved_by uuid,
  device_id text,
  label text
);
create index if not exists sch_snapshots_sched on public.sch_schedule_snapshots (schedule_id, rev desc);

-- ---------- 設定 ----------
create table if not exists public.sch_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------- 角色輔助函式（security definer 避免 RLS 遞迴） ----------
create or replace function public.sch_my_role()
returns text
language sql stable security definer
set search_path = public
as $$
  select role from public.sch_profiles where id = auth.uid() and is_active limit 1;
$$;

create or replace function public.sch_is_editor()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select role in ('owner','manager') from public.sch_profiles where id = auth.uid() and is_active limit 1), false);
$$;

-- ---------- RLS ----------
alter table public.sch_profiles enable row level security;
alter table public.sch_staff enable row level security;
alter table public.sch_timetables enable row level security;
alter table public.sch_schedules enable row level security;
alter table public.sch_schedule_snapshots enable row level security;
alter table public.sch_settings enable row level security;

drop policy if exists sch_profiles_select on public.sch_profiles;
create policy sch_profiles_select on public.sch_profiles for select to authenticated
  using (id = auth.uid() or public.sch_is_editor());
drop policy if exists sch_profiles_owner_all on public.sch_profiles;
create policy sch_profiles_owner_all on public.sch_profiles for all to authenticated
  using (public.sch_my_role() = 'owner') with check (public.sch_my_role() = 'owner');

drop policy if exists sch_staff_select on public.sch_staff;
create policy sch_staff_select on public.sch_staff for select to authenticated using (public.sch_my_role() is not null);
drop policy if exists sch_staff_insert on public.sch_staff;
create policy sch_staff_insert on public.sch_staff for insert to authenticated with check (public.sch_is_editor());
drop policy if exists sch_staff_update on public.sch_staff;
create policy sch_staff_update on public.sch_staff for update to authenticated using (public.sch_is_editor()) with check (public.sch_is_editor());
drop policy if exists sch_staff_delete on public.sch_staff;
create policy sch_staff_delete on public.sch_staff for delete to authenticated using (public.sch_my_role() = 'owner');

drop policy if exists sch_timetables_select on public.sch_timetables;
create policy sch_timetables_select on public.sch_timetables for select to authenticated using (public.sch_my_role() is not null);
drop policy if exists sch_timetables_write on public.sch_timetables;
create policy sch_timetables_write on public.sch_timetables for all to authenticated using (public.sch_is_editor()) with check (public.sch_is_editor());

drop policy if exists sch_settings_select on public.sch_settings;
create policy sch_settings_select on public.sch_settings for select to authenticated using (public.sch_my_role() is not null);
drop policy if exists sch_settings_write on public.sch_settings;
create policy sch_settings_write on public.sch_settings for all to authenticated using (public.sch_is_editor()) with check (public.sch_is_editor());

drop policy if exists sch_schedules_select on public.sch_schedules;
create policy sch_schedules_select on public.sch_schedules for select to authenticated using (public.sch_my_role() is not null);
drop policy if exists sch_schedules_write on public.sch_schedules;
create policy sch_schedules_write on public.sch_schedules for all to authenticated using (public.sch_is_editor()) with check (public.sch_is_editor());

drop policy if exists sch_snapshots_select on public.sch_schedule_snapshots;
create policy sch_snapshots_select on public.sch_schedule_snapshots for select to authenticated using (public.sch_my_role() is not null);
drop policy if exists sch_snapshots_write on public.sch_schedule_snapshots;
create policy sch_snapshots_write on public.sch_schedule_snapshots for all to authenticated using (public.sch_is_editor()) with check (public.sch_is_editor());

-- ---------- 存檔：後存者為準＋每次存檔留快照 ----------
create or replace function public.sch_save_schedule(
  p_id uuid,
  p_year_month text,
  p_name text,
  p_data jsonb,
  p_base_rev int,
  p_device text default null,
  p_label text default null
)
returns jsonb
language plpgsql security invoker
set search_path = public
as $$
declare
  v_rev int;
  v_prev_at timestamptz;
  v_conflict boolean := false;
  v_new_rev int;
begin
  if not public.sch_is_editor() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select rev, updated_at into v_rev, v_prev_at from public.sch_schedules where id = p_id for update;

  if not found then
    insert into public.sch_schedules (id, year_month, name, data, rev, updated_by, updated_at)
      values (p_id, p_year_month, p_name, p_data, 1, auth.uid(), now());
    insert into public.sch_schedule_snapshots (schedule_id, rev, data, saved_by, device_id, label)
      values (p_id, 1, p_data, auth.uid(), p_device, p_label);
    return jsonb_build_object('rev', 1, 'conflict', false);
  end if;

  if v_rev <> p_base_rev then
    v_conflict := true;
  end if;
  v_new_rev := v_rev + 1;

  update public.sch_schedules
     set data = p_data, name = p_name, rev = v_new_rev, updated_by = auth.uid(), updated_at = now()
   where id = p_id;

  insert into public.sch_schedule_snapshots (schedule_id, rev, data, saved_by, device_id, label)
    values (p_id, v_new_rev, p_data, auth.uid(), p_device, p_label);

  -- 只保留最近 80 份快照
  delete from public.sch_schedule_snapshots
   where schedule_id = p_id
     and id not in (
       select id from public.sch_schedule_snapshots where schedule_id = p_id order by rev desc limit 80
     );

  return jsonb_build_object(
    'rev', v_new_rev,
    'conflict', v_conflict,
    'overwritten_rev', case when v_conflict then v_rev end,
    'overwritten_at', case when v_conflict then v_prev_at end
  );
end;
$$;

grant execute on function public.sch_save_schedule(uuid, text, text, jsonb, int, text, text) to authenticated;
grant execute on function public.sch_my_role() to authenticated;
grant execute on function public.sch_is_editor() to authenticated;

-- 同月份只能有一份正式版
create or replace function public.sch_publish_schedule(p_id uuid)
returns void
language plpgsql security invoker
set search_path = public
as $$
declare v_ym text;
begin
  if not public.sch_is_editor() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select year_month into v_ym from public.sch_schedules where id = p_id;
  if v_ym is null then return; end if;
  update public.sch_schedules set is_published = false where year_month = v_ym and id <> p_id;
  update public.sch_schedules set is_published = true where id = p_id;
end;
$$;
grant execute on function public.sch_publish_schedule(uuid) to authenticated;
