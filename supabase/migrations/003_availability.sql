-- 003：人員「可上時段」（常規限制，1/2 院長定案）。在 Supabase SQL Editor 執行，可重複執行。
--
-- availability jsonb：{ "allowed": ["1|EV","2|EV",…] | null, "max_per_day": 1 | null, "note": "…" }
-- - allowed = null（或欄位為 {}）＝全部可上；key 為「星期|診別」，星期 0=日…6=六，診別 AM/PM/EV。
-- - max_per_day = null ＝ 依身分（兼職 1、正職 2）。
-- - 前端檢核：排到時段外只警示；之後的排班引擎視為硬限制。
alter table public.sch_staff add column if not exists availability jsonb not null default '{}'::jsonb;
