# Run the combined project locally

Open `app/` for the phone app and `web/` for the admin site. Both use the shared operations database. There is one sign-in and one sign-out.

```sh
cd app
npm ci
npm start
```

```sh
cd web
npm ci
npm run dev
```

Put the shared public Supabase URL and anon key in `app/.env.local` and `web/.env`. Do not add a second Numbers URL. `npm run setup:demo` copies only those shared public settings from a neighboring CrewHub app when they are missing. It does not copy hosted Numbers rows.

Hosted Numbers records have not been migrated. An empty shared database is not a completed data migration. See `DEMO.md` for the local checks and the remaining limits.

The active database chain is `supabase/migrations/`, in filename order. The files under `app/src/numbers/supabase/migrations/` are the historical Numbers source. Do not apply that chain to the operations database.
