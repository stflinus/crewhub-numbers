# Start here — CrewHub combined demo

Use the [README quick start](README.md#quick-start) for the current branch, environment files, test accounts, phone connection, and known limits.

From the repository root, after configuring `app/.env` and `web/.env` with the same **crewhub-dev** backend:

```sh
npm --prefix app ci
npm --prefix web ci
```

Start the native app:

```sh
npm --prefix app start -- --go -c
```

Start the admin website in a second terminal:

```sh
npm --prefix web run dev
```

There is no root `package.json`. Plain `npm start` works inside `app/`; the website uses `npm run dev` inside `web/`.

The [README](README.md#2-configure-the-shared-development-backend) contains the development URL and public key; its [test-account section](README.md#test-accounts-and-walkthrough) lists all eight logins and their shared development password. Copy the settings into your own local environment files. The existing backend already contains imported development deals and a report snapshot; starting either client does not import Google Sheets or run migrations.

Use the active root `supabase/migrations/` chain for coordinated backend changes, not the historical Numbers migrations under `app/src/numbers/`. This is a development checkpoint; phone acceptance testing and production release work remain open.
