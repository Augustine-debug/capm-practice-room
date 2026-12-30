create schema if not exists private;

-- One row per finished attempt. t is the finish time in ms, the ID the app already uses.
create table public.attempts (
  user_id uuid   not null default auth.uid() references auth.users on delete cascade,
  t       bigint not null check (t > 0),
  data    jsonb,                          -- the cpr.history entry; null once deleted
  deleted boolean not null default false,
  primary key (user_id, t),
  check (deleted = (data is null)),
  check (data is null or (jsonb_typeof(data) = 'object' and octet_length(data::text) < 20000))
);

-- One row per question and list: the latest state wins.
create table public.question_state (
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  kind        text not null,
  question_id int  not null check (question_id between 1 and 5000),
  value       text not null,
  changed_at  timestamptz not null,       -- when it changed on the device
  primary key (user_id, kind, question_id),
  check ((kind = 'mistake' and value in ('wrong', 'right'))
      or (kind = 'card'    and value in ('know', 'again', 'none')))
);

-- Only signed-in users, and only their own rows. No delete right: deleting an attempt marks the row.
revoke all on public.attempts, public.question_state from public, anon, authenticated;
grant select, insert, update on public.attempts, public.question_state to authenticated;
alter table public.attempts       enable row level security;
alter table public.question_state enable row level security;

create policy "own attempts: read"   on public.attempts for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own attempts: add"    on public.attempts for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "own attempts: change" on public.attempts for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "own state: read"      on public.question_state for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own state: add"       on public.question_state for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "own state: change"    on public.question_state for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- A saved attempt never changes; it can only be deleted, and a deleted one never comes back.
create function private.attempts_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.deleted or not new.deleted then return null; end if;  -- skip this row
  return new;
end $$;
create trigger attempts_guard before update on public.attempts
  for each row execute function private.attempts_guard();

-- Keep the newest 30 attempts, as the app does, and the newest 200 deletion marks.
create function private.attempts_trim() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.attempts a using (
    select user_id, t, deleted,
           row_number() over (partition by user_id, deleted order by t desc) as n
    from public.attempts
    where user_id in (select distinct user_id from added)
  ) r
  where a.user_id = r.user_id and a.t = r.t
    and r.n > case when r.deleted then 200 else 30 end;
  return null;
end $$;
create trigger attempts_trim after insert on public.attempts
  referencing new table as added
  for each statement execute function private.attempts_trim();

-- Older changes never overwrite newer ones, and a device clock set ahead cannot win for ever.
create function private.state_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.changed_at := least(new.changed_at, now());
  if tg_op = 'UPDATE' and new.changed_at <= old.changed_at then return null; end if;
  return new;
end $$;
create trigger state_guard before insert or update on public.question_state
  for each row execute function private.state_guard();

-- "Delete my account": removes the caller's own account; both tables empty with it.
create function public.delete_my_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = (select auth.uid());
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
