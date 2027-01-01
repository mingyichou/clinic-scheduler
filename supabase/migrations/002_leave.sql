-- 002：特休帳 ＋ 發布／撤回（1/2 院長定案）。在 Supabase SQL Editor 執行，可重複執行。
--
-- 設計：
-- - 餘額＝法定額度（到職日週年制，前端算）＋ 手動調整差額（本表）－ 已發布班表中的特休時數（前端從 sch_schedules.is_published 即時算）。
--   所以發布＝扣、撤回發布＝自動加回，伺服器不另存扣除紀錄。
-- - 同月最多一版正式版；要換版必須先撤回。正式版唯讀（存檔 RPC 會拒絕）。

-- ---------- 班表：發布時間與發布者 ----------
alter table public.sch_schedules add column if not exists published_at timestamptz;
alter table public.sch_schedules add column if not exists published_by uuid;

-- ---------- 特休帳手動調整（院長／主管「強制設定剩餘」） ----------
create table if not exists public.sch_leave_adjustments (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.sch_staff(id) on delete cascade,
  effective_date date not null,            -- 歸屬哪一個週年期
  hours numeric(7,2) not null,             -- 差額（小時；正＝加、負＝減）
  result_hours numeric(7,2),               -- 調整後餘額（紀錄用）
  reason text not null default '',
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists sch_leave_adj_staff on public.sch_leave_adjustments (staff_id, effective_date);

alter table public.sch_leave_adjustments enable row level security;

-- 院長／主管看全部；員工只看自己的（帳號對應的人員）
drop policy if exists sch_leave_adj_select on public.sch_leave_adjustments;
create policy sch_leave_adj_select on public.sch_leave_adjustments for select to authenticated
  using (
    public.sch_is_editor()
    or staff_id = (select staff_id from public.sch_profiles where id = auth.uid() and is_active limit 1)
  );
drop policy if exists sch_leave_adj_insert on public.sch_leave_adjustments;
create policy sch_leave_adj_insert on public.sch_leave_adjustments for insert to authenticated
  with check (public.sch_is_editor());
drop policy if exists sch_leave_adj_update on public.sch_leave_adjustments;
create policy sch_leave_adj_update on public.sch_leave_adjustments for update to authenticated
  using (public.sch_is_editor()) with check (public.sch_is_editor());
drop policy if exists sch_leave_adj_delete on public.sch_leave_adjustments;
create policy sch_leave_adj_delete on public.sch_leave_adjustments for delete to authenticated
  using (public.sch_my_role() = 'owner');

-- ---------- 發布：同月只能一版，已有正式版要先撤回 ----------
create or replace function public.sch_publish_schedule(p_id uuid)
returns void
language plpgsql security invoker
set search_path = public
as $$
declare
  v_ym text;
  v_other text;
begin
  if not public.sch_is_editor() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select year_month into v_ym from public.sch_schedules where id = p_id;
  if v_ym is null then return; end if;
  select name into v_other from public.sch_schedules where year_month = v_ym and id <> p_id and is_published limit 1;
  if v_other is not null then
    raise exception '同月已有正式版「%」，請先撤回發布', v_other using errcode = 'P0001';
  end if;
  update public.sch_schedules
     set is_published = true, published_at = now(), published_by = auth.uid()
   where id = p_id;
end;
$$;
grant execute on function public.sch_publish_schedule(uuid) to authenticated;

create or replace function public.sch_unpublish_schedule(p_id uuid)
returns void
language plpgsql security invoker
set search_path = public
as $$
begin
  if not public.sch_is_editor() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  update public.sch_schedules
     set is_published = false, published_at = null, published_by = null
   where id = p_id;
end;
$$;
grant execute on function public.sch_unpublish_schedule(uuid) to authenticated;

-- ---------- 存檔：正式版唯讀 ----------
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
  v_published boolean;
  v_conflict boolean := false;
  v_new_rev int;
begin
  if not public.sch_is_editor() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select rev, updated_at, is_published into v_rev, v_prev_at, v_published from public.sch_schedules where id = p_id for update;

  if not found then
    insert into public.sch_schedules (id, year_month, name, data, rev, updated_by, updated_at)
      values (p_id, p_year_month, p_name, p_data, 1, auth.uid(), now());
    insert into public.sch_schedule_snapshots (schedule_id, rev, data, saved_by, device_id, label)
      values (p_id, 1, p_data, auth.uid(), p_device, p_label);
    return jsonb_build_object('rev', 1, 'conflict', false);
  end if;

  if v_published then
    raise exception '此版本已發布為正式版（唯讀），請先撤回發布再修改' using errcode = 'P0001';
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
