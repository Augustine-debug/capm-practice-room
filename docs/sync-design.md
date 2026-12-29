# Design: progress on more than one device (v1.2, #29)

**Status: draft for Duy's review.** Nothing here is built yet, and no Supabase project exists. If approved, this becomes decision D16 in [decisions.md](decisions.md) and replaces D5.

## In short

- Signing in is **optional**, with Google. Without it, the app works exactly as today.
- When signed in, history, the mistakes list and flashcard marks follow the candidate to every device.
- The browser copy stays the one the app reads and writes. Supabase holds a second copy that is kept in step in the background, so if Supabase is down or paused, practice goes on.
- The site stays static on Vercel: no server, no build step (D1 and D7 are unchanged).
- The question bank stays in `data/questions.json` (D2), and feedback stays in the Google Form (D8), where "Report this question" already fills in the question ID.

## Options weighed

| Option | For | Against |
|---|---|---|
| Export and import a file | No account, no personal data, very little code; keeps D5 | By hand every time; awkward on phones; most people will not do it |
| **Sign-in with Supabase (proposed)** | Automatic; also a backup if browser data is cleared | Personal data to look after, a privacy page, one more service that can fail |

## What is synced

| Browser key | Content | Synced |
|---|---|---|
| `cpr.history` | Last 30 attempts, with every answer | Yes |
| `cpr.wrong` | IDs of questions to review | Yes |
| `cpr.cards` | Flashcard marks: know / again | Yes |
| `cpr.session` | The attempt in progress | **Not in the first version** (see open questions) |
| `cpr.lang`, `cpr.theme`, `cpr.detailOpen`, `cpr.hintClosed` | Display choices | No, they belong to each device |

A full mock takes about 4 KB, so 30 of them take about 120 KB. The free 500 MB is enough for roughly 3,000 people with a completely full history, and far more in practice.

## Database

Two tables. Every rule that protects data is in the database, because anyone can call it without going through the app.

```sql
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
```

**Tested so far:** this SQL was run on a local Postgres 16 with stand-ins for Supabase's users and roles. Another account and a signed-out visitor could not read or change the data; the 30-attempt limit, deletion, "latest wins" and account deletion worked. It still has to be repeated on a real Supabase project.

The publishable key will be visible in the page source. That is normal: it grants nothing by itself, and the rules above decide what each person can reach. The secret key is never used by the app and never goes into the repo.

## How two copies become one

| Situation | Result |
|---|---|
| Attempts made on two devices | Both kept, newest 30 |
| Attempt deleted on one device | Deleted on the others at their next sync |
| "Clear history" | Deletes every attempt shown on that device; one still waiting to be sent from another device can appear later |
| Same question wrong on one device, right later on another | The later one wins, so it leaves the mistakes list |
| Flashcard marked on two devices | The later mark wins; "reset" counts as a mark |
| **First sign-in with progress already in the browser** | Attempts are added to the account. Mistakes and cards have no times yet: a mistake takes the time of the latest attempt containing that question; anything else counts as oldest, so it fills gaps and never overwrites the account |

**When it syncs:** when the app opens, when the page becomes visible again, after an attempt is submitted, a few seconds after a mistake or card changes, and before signing out. Changes not yet sent are listed under `cpr.sync` and tried again next time. A sync never redraws the screen during an exam.

## Signing in and out

- **Google only.** Supabase's built-in email sender delivers only to members of the project team, so email links would need a separate mail service and a domain.
- **PKCE sign-in, not the implicit kind.** The implicit kind returns the sign-in token after `#` in the address, which is where the app keeps its pages (`#/cards`). PKCE returns `?code=…` instead.
- **The Supabase library loads only when needed:** on tapping Sign in, on return from Google, or when already signed in. It is about 57 KB compressed; everyone else downloads nothing extra. It is stored in the repo at a fixed version, not loaded from a CDN.
- **Signing out** sends what is waiting, then removes the synced progress from that browser, so the next person on a shared computer does not see it. If something could not be sent, the app says so and asks first.
- **An expired sign-in is not a sign-out:** progress stays in the browser. If a different account then signs in, the app does not mix the two; it asks first.
- **Delete my account** is on the About page, with confirmation. The app asks whether to keep the copy in this browser.
- Starting or resuming an exam never asks for sign-in.

## Privacy

Google passes on the email address, name and picture link, and Supabase stores them with the account; the app only shows the email. New `#/privacy` page: what is stored, where, why, and how to delete it.

Text to change, since it would no longer be true for everyone: README, the history footer and clear-history dialog, the About page, PRD privacy row. "No sign-up" becomes "No sign-up needed".

## Risks

| Risk | Answer |
|---|---|
| A free project with little activity over 7 days is paused | The app keeps working from the browser copy and sends changes after it is resumed. Supabase emails a warning about a week before. The Pro plan removes the limit; not needed at launch |
| A mistake in the access rules exposes data | Automated test with two accounts before release, plus Supabase's security advisor |
| Preview links write to real data | A second free project for previews and local work (the free plan allows two) |
| A sync bug damages someone's progress | Before the first merge, the app keeps a copy of the old browser data under `cpr.backup` |

## Work plan

1. **Duy:** approve this design and create the Google sign-in credentials in Google Cloud (Claude can write the steps).
2. Create the Supabase projects, apply the SQL, test access with two accounts.
3. `js/sync.js`: merge rules first, with tests that need no network; then sending and receiving.
4. Sign in/out, account deletion, privacy page, wording changes.
5. Try on a real phone and a computer: both directions, offline, expired sign-in, Supabase paused.
6. PRD v1.9 and decision D16, then release.

## Open questions for Duy

1. **Go with sign-in, not export/import?** Proposed: yes.
2. **Leave the attempt in progress out of the first version?** Proposed: yes. Two devices could run the same exam with two clocks, which needs its own rules and dialogs. Finished attempts cover most of the need.
3. **Where should the data live?** Proposed: Singapore, closest to candidates in Vietnam. It cannot be changed later without moving to a new project.
4. **Remove progress from the browser on sign-out?** Proposed: yes, for shared computers.
