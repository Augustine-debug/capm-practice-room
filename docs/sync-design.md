# Design: progress on more than one device (v1.2, #29)

**Status: approved by Duy on 30 December 2026 (decision D16), built for v1.2.** Preview links and `localhost` use a test project; the live site uses its own. Setup and release steps: [sync-setup.md](sync-setup.md).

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
| **Sign-in with Supabase (chosen)** | Automatic; also a backup if browser data is cleared | Personal data to look after, a privacy page, one more service that can fail |

## What is synced

| Browser key | Content | Synced |
|---|---|---|
| `cpr.history` | Last 30 attempts, with every answer | Yes |
| `cpr.wrong` | IDs of questions to review | Yes |
| `cpr.cards` | Flashcard marks: know / again | Yes |
| `cpr.session` | The attempt in progress | **Not in the first version** (see decisions) |
| `cpr.lang`, `cpr.theme`, `cpr.detailOpen`, `cpr.hintClosed` | Display choices | No, they belong to each device |

A full mock takes about 4 KB, so 30 of them take about 120 KB. The free 500 MB is enough for roughly 3,000 people with a completely full history, and far more in practice.

## Database

Two tables. Every rule that protects data is in the database, because anyone can call it without going through the app.

The SQL is in [supabase/migrations](../supabase/migrations): `attempts` (one row per finished attempt) and `question_state` (one row per question and list, the latest change wins). Row level security lets each account reach only its own rows.

[supabase/tests/access.sql](../supabase/tests/access.sql) checks this with two made-up accounts and a signed-out visitor. It passed on the test project on 30 December 2026. Supabase's security advisor gives one warning, which is intended: a signed-in person can call `delete_my_account`, and it can only delete the caller.

The publishable key will be visible in the page source. That is normal: it grants nothing by itself, and the rules above decide what each person can reach. The secret key is never used by the app and never goes into the repo.

## How two copies become one

| Situation | Result |
|---|---|
| Attempts made on two devices | Both kept, newest 30 |
| Attempt deleted on one device | Deleted on the others at their next sync. The account remembers the newest 900 deletions; a device away for longer than that could bring an older one back |
| "Clear history" | Deletes every attempt shown on that device; one still waiting to be sent from another device can appear later |
| Same question wrong on one device, right later on another | The later one wins, so it leaves the mistakes list |
| Flashcard marked on two devices | The later mark wins; "reset" counts as a mark |
| **First sign-in with progress already in the browser** | Attempts are added to the account. Mistakes and cards have no times yet: a mistake takes the time of the latest attempt containing that question; anything else counts as oldest, so it fills gaps and never overwrites the account |

**When it syncs:** when the app opens, when the page becomes visible again, after an attempt is submitted, a few seconds after a mistake or card changes, and before signing out. Changes not yet sent are listed under `cpr.sync` and tried again next time. A sync never redraws the screen during an exam.

## Signing in and out

- **Google only.** Supabase's built-in email sender delivers only to members of the project team, so email links would need a separate mail service and a domain.
- **PKCE sign-in, not the implicit kind.** The implicit kind returns the sign-in token after `#` in the address, which is where the app keeps its pages (`#/cards`). PKCE returns `?code=…` instead. The app takes the code out of the address at once, so the visit counter never sees it.
- **The Supabase library loads only when needed:** on tapping Sign in, on return from Google, or when already signed in. It is about 57 KB compressed; everyone else downloads nothing extra. It is stored in the repo at a fixed version, not loaded from a CDN.
- **Signing out** sends what is waiting, then removes the synced progress from that browser, so the next person on a shared computer does not see it. If something could not be sent, the app says so and asks first.
- **An expired sign-in is not a sign-out:** progress stays in the browser. If a different account then signs in, the app does not mix the two; it asks first. The same email with a new account (deleted and made again) counts as the same person: the progress here goes to the new account.
- **Delete my account** is on the Account page (`#/account`), with confirmation. The app asks whether to keep the copy in this browser.
- Starting or resuming an exam never asks for sign-in.

## Privacy

Google passes on the email address, name and picture link, and Supabase stores them with the account; the app only shows the email. New page `privacy.html` (a real address, which Google asks for): what is stored, where, why, and how to delete it.

The README, home page, About page and PRD were updated with v1.2.

## Risks

| Risk | Answer |
|---|---|
| A free project with little activity over 7 days is paused | The app keeps working from the browser copy and sends changes after it is resumed. Supabase emails a warning about a week before. The Pro plan removes the limit; not needed at launch |
| A mistake in the access rules exposes data | Automated test with two accounts before release, plus Supabase's security advisor |
| Preview links write to real data | A second free project for previews and local work (the free plan allows two) |
| A sync bug damages someone's progress | Before the first merge, the app keeps a copy of the old browser data under `cpr.backup` |

## Decisions (Duy, 30 December 2026)

1. Sign-in, not export and import.
2. The attempt in progress is left out of the first version. Two devices could run the same exam with two clocks, which needs its own rules.
3. Data is stored in Singapore. It cannot be moved later without a new project.
4. Signing out removes the synced progress from the browser. An unfinished attempt was never sent, so it stays.

## Tests

- `node --test tests/sync.test.js`: the merge rules (also runs on GitHub).
- `tests/sync.e2e.js`: two browsers, offline, expired sign-in, two accounts, sign-out and deletion, against a stand-in for Supabase.
- `supabase/tests/access.sql`: who can reach what in the database.
- Real Google sign-in on preview links, 30 December 2026: an attempt made on a computer was sent to the account and fetched by a phone.
