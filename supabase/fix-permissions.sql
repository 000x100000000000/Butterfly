-- =====================================================================
-- 蝶舞香港 · 權限修補腳本 (Permission Patch)
-- ButterflyHK — Permission Patch Script
--
-- 用途 / Purpose:
--   修補 RLS 策略已就緒、但缺少表級 GRANT 授權的問題。
--   症狀：所有 API 呼叫回傳
--     "permission denied for table profiles" (42501)
--   導致：學生成績寫不進去、老師讀不到任何資料。
--
-- 執行方法 / How to run:
--   Supabase 後台 → SQL Editor → New query → 貼上全部 → Run
--   （可以重複執行，不會造成副作用）
--
-- ⚠️ 本腳本同時確保 handle_new_user 觸發器存在並可正常運作，
--    讓新建立的帳號自動產生 profiles 資料列。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. 表權限授予 / Table privileges
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select, insert, update on public.profiles       to authenticated;
grant select, insert          on public.quiz_attempts  to authenticated;
grant select, insert          on public.matching_scores to authenticated;
grant select, insert          on public.chat_messages  to authenticated;

-- ⚠️ 刻意不授予 DELETE / UPDATE（成績表）：
--    學生只能新增與讀取自己的記錄，成績寫入後不可篡改。

grant usage, select on all sequences in schema public to authenticated;

-- ---------------------------------------------------------------------
-- 2. 確認 RLS 已啟用 / Make sure RLS is on
-- ---------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.quiz_attempts  enable row level security;
alter table public.chat_messages  enable row level security;
alter table public.matching_scores enable row level security;

-- ---------------------------------------------------------------------
-- 3. 確保 profile 自動建立觸發器存在 / Ensure the profile trigger exists
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, display_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'username', '學生'),
    'student'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 4. 補建既有帳號缺少的 profile 資料列
--    Backfill profiles for accounts created before the trigger was installed
-- ---------------------------------------------------------------------
insert into public.profiles (id, username, display_name, role)
select
  u.id,
  coalesce(u.raw_user_meta_data->>'username', split_part(u.email, '@', 1)),
  coalesce(u.raw_user_meta_data->>'display_name',
           u.raw_user_meta_data->>'username',
           split_part(u.email, '@', 1)),
  'student'
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 5. 驗證 / Verification
--    執行完後跑這段，應該看到每張表的 granted 都為 true
-- ---------------------------------------------------------------------
select
  table_name,
  grantee,
  string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('profiles','quiz_attempts','matching_scores','chat_messages')
  and grantee = 'authenticated'
group by table_name, grantee
order by table_name;

-- =====================================================================
-- 完成後：執行「提升教師角色」的 SQL（見 README 步驟 5.2）
-- =====================================================================
