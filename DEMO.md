# Historical integration log

This file records an earlier integration pass, before the saved report snapshot, imported development deals, completed expense workflow, P&L, and native admin screens described in the [current README](README.md) were added. Statements below about unmigrated hosted rows, missing web Numbers screens, and unavailable expenses describe that earlier pass.

**For Paul's handoff, use [README.md](README.md#quick-start).** Do not use this historical checklist as the current feature or acceptance-test status.

---

# CrewHub combined project

This is a local development copy, not a production migration.

The phone app signs in once. Home and More open Numbers with that same session. Numbers includes deal lists, notes, reports, commission preparation, the employee directory, and unfinished expense and approval screens. Pay documents remain at `/pay`. Commission preparation stays at `/numbers/pay`. Signing out clears both areas.

## Run on the development laptop

1. In `app/` and `web/`, run `npm ci`.
2. Put the shared public connection in `app/.env.local` and `web/.env`: `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` for the phone app, and `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the website. Do not set a second Numbers URL or key. `npm run setup:demo` copies only those public CrewHub settings when they are missing. `--numbers` is ignored and does not copy hosted Numbers rows.
3. Run `npm start -- --go --clear` inside `app/` and open the app in Expo Go on a test phone. Push notifications need a real development build. For a browser walkthrough of the phone app, run `npm run web`. For the admin website, run `npm run dev` inside `web/`.
4. Sign in once. Home opens Numbers without another password. A person with no explicit employee-code link sees a setup message and can still use scheduling.

## Suggested walkthrough

- CrewHub: Home, Calendar, Travel, Help Desk, More.
- Numbers as admin: All deals and notes, Reports, Pay commission preparation, Employees.
- Numbers as rep: My deals, restricted reports, personal pay and the employee-ID directory.
- Back to CrewHub: pay documents, time off and account settings.

## What this demo does and does not combine

The phone app uses one Supabase client, one session key (`crewhub-session`), and one sign-out. The old Numbers session key is discarded. Permissions, teams, and retained road-team access come from the shared operations database.

No hosted database was changed, and hosted Numbers records have not been migrated. Do not apply the historical Numbers migrations under `app/src/numbers/supabase/migrations/` to the operations database. The adapted schema is already in `supabase/migrations/`. The `web/` admin website has not been given a Numbers module. An empty shared database is not a completed data migration.

Expense submission, first approval and final approval were unfinished in the Numbers source and remain clearly marked unavailable. Commission preparation is not an approved paycheck. Reports retain the source module's existing development-manifest assumptions and disclosures. This integration adds no fabricated customer records or payments.

## Verification

From `app/`:

```sh
npm run typecheck
npm run test:numbers
npx playwright install chromium
npm run test:integration
npm run lint
```

`npm run test:integration` builds a fixture export and checks one session in the browser. It never contacts a hosted database. `npm run test:integration:local` is separate: it uses a local database and PostgREST. Neither one copies hosted Numbers records. Do not use those exports for a meeting.

Phase 4 development checks that passed in this workspace:

- App and web typechecks passed. App ESLint passed with 0 errors and 0 warnings. The web package has no ESLint configuration.
- The three Numbers regression suites passed (`deal_display_checks_passed`, `show_report_checks_passed`, `manifest_preview_checks_passed`).
- `npm run test:integration` passed 15 fixture browser scenarios. That includes the earlier session checks plus an authorized deal note and a report that shows the missing Google manifest credential instead of figures. Those scenarios use a local fixture server, not Postgres.
- `npm run test:integration:local` applied the operations migrations on a fresh local database. The row-level security, help-desk, foundation, and Numbers SQL suites completed with no failed checks. Authenticated browser checks passed against PostgREST. The web admin walkthrough signed in as an administrator and opened People, Teams, the staffing board, and pay documents, then signed in as a rep and confirmed People and paystub upload were not available. The local containers were removed afterward.
- `npx expo-doctor` passed 20 of 20 checks after aligning the Expo SDK 58 packages and adding `expo-font`.
- `npm run lint` passed. Android and iOS JavaScript bundles exported (`expo export`); those were bundle checks, not device builds, and no `android/` or `ios/` project was created. The web export used by the fixture and local suites also completed.
- `SINGLE_LOGIN_INTEGRATION_COMPLETE` remains true for the one-login development check only. It does not mean hosted rows were migrated.

Hosted Numbers records have not been migrated. An empty shared database is not a data migration. No hosted validation or production deployment has been performed.

## Source versions

- CrewHub base: `Plabounty/crewhub-app`, `main`, `d36ad8997c1de473ab709d6040a0beefe524d1f2`.
- Numbers source: `stflinus/crewhub-numbers`, `dev`, `416c64c12aa8c2bca0c9fbf81cdbdb2c2bc72b0b`.
