-- Who can reach what, checked with two made-up accounts. Run it in the SQL editor of a Supabase project
-- after the migrations. It ends with 'all checks passed' or stops at the failed check; nothing is kept.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.com'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.com');

do $$
declare
  a constant text := '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';
  b constant text := '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated"}';
  n int; v text; ok boolean;
begin
  -- Account A
  perform set_config('request.jwt.claims', a, true);
  set local role authenticated;
  insert into public.attempts (t, data) select g, '{"n":1}' from generate_series(1, 35) g;
  select count(*) into n from public.attempts;
  assert n = 30, 'only the newest 30 attempts are kept';
  insert into public.attempts (t, data, deleted) values (35, null, true)
    on conflict (user_id, t) do update set data = excluded.data, deleted = excluded.deleted;
  insert into public.attempts (t, data, deleted) values (35, '{"n":2}', false)
    on conflict (user_id, t) do update set data = excluded.data, deleted = excluded.deleted;
  select deleted into ok from public.attempts where t = 35;
  assert ok, 'a deleted attempt stays deleted';
  insert into public.attempts (t, data, deleted) select g, null, true from generate_series(1001, 1950) g;
  select count(*) filter (where deleted) into n from public.attempts;
  assert n = 900, 'the newest 900 deletion marks are kept';
  select count(*) filter (where not deleted) into n from public.attempts;
  assert n = 29, 'deletion marks do not push attempts out';

  insert into public.question_state (kind, question_id, value, changed_at) values ('mistake', 1, 'right', '2026-01-02');
  insert into public.question_state (kind, question_id, value, changed_at) values ('mistake', 1, 'wrong', '2026-01-01')
    on conflict (user_id, kind, question_id) do update set value = excluded.value, changed_at = excluded.changed_at;
  select value into v from public.question_state where kind = 'mistake';
  assert v = 'right', 'an older change does not win';
  insert into public.question_state (kind, question_id, value, changed_at) values ('card', 1, 'know', '2099-01-01');
  select changed_at <= now() into ok from public.question_state where kind = 'card';
  assert ok, 'a time in the future is brought back to now';

  ok := false;
  begin insert into public.attempts (t, data) values (99, jsonb_build_object('x', repeat('a', 70000)));
  exception when check_violation then ok := true; end;
  assert ok, 'an oversized attempt is refused';
  ok := false;
  begin delete from public.attempts; exception when insufficient_privilege then ok := true; end;
  assert ok, 'rows cannot be deleted directly';

  -- Account B must not reach A's rows
  perform set_config('request.jwt.claims', b, true);
  select (select count(*) from public.attempts) + (select count(*) from public.question_state) into n;
  assert n = 0, 'B sees nothing of A';
  update public.attempts set data = null, deleted = true;
  get diagnostics n = row_count;
  assert n = 0, 'B changes nothing of A';
  ok := false;
  begin insert into public.attempts (user_id, t, data) values ('00000000-0000-4000-8000-00000000000a', 500, '{}');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B cannot write as A';

  -- Signed out
  set local role anon;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  ok := false;
  begin perform 1 from public.attempts; exception when insufficient_privilege then ok := true; end;
  assert ok, 'signed-out visitors cannot read attempts';
  ok := false;
  begin perform 1 from public.question_state; exception when insufficient_privilege then ok := true; end;
  assert ok, 'signed-out visitors cannot read question_state';
  ok := false;
  begin perform public.delete_my_account(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'signed-out visitors cannot call delete_my_account';

  -- A deletes the account
  set local role authenticated;
  perform set_config('request.jwt.claims', a, true);
  perform public.delete_my_account();
  reset role;
  select count(*) into n from auth.users where id::text like '00000000-0000-4000-8000-%';
  assert n = 1, 'only A is deleted';
  select (select count(*) from public.attempts where user_id = '00000000-0000-4000-8000-00000000000a')
       + (select count(*) from public.question_state where user_id = '00000000-0000-4000-8000-00000000000a') into n;
  assert n = 0, 'A''s rows go with the account';
end $$;
rollback;
select 'all checks passed' as result;
