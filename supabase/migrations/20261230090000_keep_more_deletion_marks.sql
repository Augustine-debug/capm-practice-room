-- A device that was away while a deletion mark was dropped would send the deleted attempt back.
-- Keep 900 marks instead of 200: with the 30 attempts this stays under the 1,000 rows one API reply can hold.
create or replace function private.attempts_trim() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.attempts a using (
    select user_id, t, deleted,
           row_number() over (partition by user_id, deleted order by t desc) as n
    from public.attempts
    where user_id in (select distinct user_id from added)
  ) r
  where a.user_id = r.user_id and a.t = r.t
    and r.n > case when r.deleted then 900 else 30 end;
  return null;
end $$;
