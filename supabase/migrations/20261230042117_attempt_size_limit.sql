-- A custom practice with the whole bank (396 questions) can pass 20 KB, so allow up to 60 KB.
alter table public.attempts drop constraint attempts_data_check;
alter table public.attempts add constraint attempts_data_check
  check (data is null or (jsonb_typeof(data) = 'object' and octet_length(data::text) < 60000));
