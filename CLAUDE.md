# Notes for Claude Code

## The Supabase test project is shared

`capm-practice-room-dev` (`cfxsdwutfjdcyyajuwus`) also holds **real data of another app**, in the schema `augustspend`. It is not a throwaway project.

- Do not delete, reset, rebuild or pause the project.
- Do not read, change or drop anything in the schema `augustspend`. This app uses only `public` and `private`.
- Keep `augustspend` in the Data API's **Exposed schemas**, and keep the **Email** provider on. The other app needs both.
- Do not delete users who sign in with email and password. They belong to the other app, and deleting one deletes its data.

If a task seems to need any of these, ask the owner first. Setup details: [docs/sync-setup.md](docs/sync-setup.md).
