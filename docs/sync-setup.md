# Setting up sign-in (Supabase and Google)

Design: [sync-design.md](sync-design.md). Part A is for preview links, part B for the live site. Menu names in the two consoles may change a little.

| | Test project | Live project |
|---|---|---|
| Used by | Preview links, `localhost` | capm-practice-room.vercel.app |
| Supabase project | `capm-practice-room-dev` (`cfxsdwutfjdcyyajuwus`), database ready | `capm-practice-room` (`bxnnvibjhispwmlmijac`), database ready |

> **The test project is shared.** It also holds real data of another app, in the schema `augustspend`. Do not delete, reset or pause the project, and leave that schema, its entry in **Exposed schemas** and the users who sign in with email alone.

## A. Test project

**1. Google Cloud** ([console.cloud.google.com](https://console.cloud.google.com/))

1. Create a project, for example `CAPM Practice Room`.
2. Open **APIs & Services > OAuth consent screen** and start the setup. App name: `CAPM Practice Room`. Audience: **External**. Fill in your email for support and contact.
3. While the app is in testing mode, only the people listed as **test users** can sign in. Add your own Gmail address.
4. Open **Credentials > Create credentials > OAuth client ID**, type **Web application**. Under **Authorized redirect URIs** add:
   `https://cfxsdwutfjdcyyajuwus.supabase.co/auth/v1/callback`
5. Keep the window with the **client ID** and **client secret** open.

**2. Supabase** ([project dashboard](https://supabase.com/dashboard/project/cfxsdwutfjdcyyajuwus))

1. **Authentication > Sign In / Providers > Google**: turn it on, paste the client ID and secret, save. The secret goes only here: never into the repo or a chat.
2. In the same place, leave the **Email** provider on. This app does not use it, but the other app in this project does.
3. **Authentication > URL Configuration**. Site URL: `http://localhost:8000`. Redirect URLs, add both:
   - `http://localhost:8000/**`
   - `https://capm-practice-room-*-di-bug.vercel.app/**`

**3. Try it** on the preview link, on a phone and a computer: sign in on both, finish a short practice on one, and open Home on the other.

## B. Live project

**Do this before merging the release:** once merged, the live site shows the Sign in button.

1. **Google Cloud > Clients**: create a second OAuth client, type **Web application**, with the redirect URI
   `https://bxnnvibjhispwmlmijac.supabase.co/auth/v1/callback`
2. **Supabase**, [live project](https://supabase.com/dashboard/project/bxnnvibjhispwmlmijac): turn **Google** on with this client's ID and secret, and turn **Email** off.
3. **URL Configuration**: Site URL `https://capm-practice-room.vercel.app/`, and the same address under Redirect URLs. Nothing else.
4. Merge, and check that `https://capm-practice-room.vercel.app/privacy.html` opens.
5. **Google Cloud > Branding**: home page `https://capm-practice-room.vercel.app/`, privacy policy `https://capm-practice-room.vercel.app/privacy.html`.
6. **Google Cloud > Audience**: **Publish app**. Until then only test users can sign in.
7. Sign in on the live site with an account that is not a test user.

If the live database is ever rebuilt (the test project must not be, see above): run the files in `supabase/migrations` in order, then `supabase/tests/access.sql`.
