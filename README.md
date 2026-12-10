# CrewHub — combined development demo

Scheduling, travel, help desk, Numbers, expenses, and show profit/loss in one project. The native app is the priority; the admin website uses the same Supabase backend.

**Handoff branch:** `main`. Use **crewhub-dev** for this walkthrough. This branch is a development checkpoint, not a production release or a completed phone acceptance test.

## Quick start

There is **no root package.json**. Install and run the two packages separately. `npm start` belongs to `app/`; the website uses `npm run dev` in `web/`.

### 1. Get this branch

For a new checkout:

```sh
git clone --branch main --single-branch https://github.com/Plabounty/crewhub-app.git
cd crewhub-app
```

For an existing checkout, commit or stash your own changes first, then fetch and switch to `main`.

Use Git, Node.js, and npm. The development laptop uses **Node.js 26.13.1**. This branch uses Expo SDK 58; the older setup guides' Node 20 recommendation is not the tested handoff environment. Keep the committed lockfiles and use `npm ci`.

### 2. Configure the shared development backend

The **crewhub-dev** connection settings and test logins are provided below for Paul's development walkthrough. Environment files remain local; copy the supplied settings into them. You do not need to create a database or rerun migrations to use the existing development backend.

- Project: `crewhub-dev`
- Project reference: `ipbuicieeqowtulemzmv`
- Project URL: `https://ipbuicieeqowtulemzmv.supabase.co`

The supplied key is a **public publishable client key**. This code reads it through the existing environment variable names ending in `ANON_KEY`.

From the repository root, make the local configuration files:

```sh
cp app/.env.example app/.env
cp web/.env.example web/.env
```

For an existing configured checkout, edit the existing files instead of overwriting them.

In `app/.env`:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://ipbuicieeqowtulemzmv.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_H94gqlnmx00v68sJjXxj3w_Fh_SFHmc
EXPO_PUBLIC_WEB_URL=http://YOUR-COMPUTER-LAN-IP:5173
```

In `web/.env`:

```dotenv
VITE_SUPABASE_URL=https://ipbuicieeqowtulemzmv.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_H94gqlnmx00v68sJjXxj3w_Fh_SFHmc
```

Both clients must use the **same** development project. Do not configure a separate Numbers database. Only public client keys belong in these environment variables; never use a service-role key, database password, or Google credential in either client.

`EXPO_PUBLIC_WEB_URL` is used for website links such as password setup and tools that still open the website. A phone cannot reach your computer through `localhost`; use your computer's LAN IP and run the website with `--host` below when testing those links. Do not copy Kai's LAN IP onto a different computer. Existing `app/.env.local` or shell variables can override `app/.env`; check those if the wrong backend is loading.

### 3. Install dependencies

From the repository root:

```sh
npm --prefix app ci
npm --prefix web ci
```

### 4. Start the native app

From the repository root:

```sh
npm --prefix app start -- --go -c
```

Equivalent, from inside `app/`:

```sh
npm start -- --go -c
```

Keep the terminal running. Open Expo Go on a compatible Android or iOS device, connect the computer and device to the same reachable Wi-Fi network, and scan the displayed QR code. For Android, Expo Go's **Enter URL** can open the exact `exp://...` address printed by Metro.

The terminal should say **Using Expo Go**. The explicit `--go` matters because this project also includes `expo-dev-client`; a development-build link such as `exp+crewhub://...` requires a separately installed development build. After the device connects, watch for Android/iOS bundling output and then the login screen.

### 5. Start the admin website

In a second terminal, from the repository root:

```sh
npm --prefix web run dev
```

Open the Local URL printed by Vite, normally `http://localhost:5173/`.

To make website links reachable from a test phone on your LAN:

```sh
npm --prefix web run dev -- --host 0.0.0.0
```

Use Vite's printed Network URL for `EXPO_PUBLIC_WEB_URL`. Restart Expo after changing its environment settings.

For a browser preview of the **Expo app**, rather than the separate admin website:

```sh
npm --prefix app run web
```

The Expo browser preview does not replace physical Android/iOS testing. Press **Ctrl+C** in each terminal to stop its server.

## Test accounts and walkthrough

Current handoff credentials supplied by Kai on **December 4, 2026**:

**Shared password for all eight test accounts: `Apricorn`** (case-sensitive).

These accounts belong to **crewhub-dev only**. They operate on shared development records.

| Account | Roles | Employee code | Main check |
| --- | --- | --- | --- |
| `admin@test.com` | `admin` | `TEST-ADMIN` | Reports, All deals, P&L, admin pages, expense first approval |
| `rep@test.com` | `rep` | `TEST-REP` | Own expenses, receipts, no-expenses submission, restricted navigation |
| `teamlead@test.com` | `team_lead` | `TEST-TEAM-LEAD` | Own expenses and team access; another person's receipt stays private |
| `support@test.com` | `support` | `TEST-SUPPORT` | Support access and role restrictions |
| `travelmanager@test.com` | `travel_manager` | `TEST-TRAVEL` | Travel-manager access and role restrictions |
| `callcenter@test.com` | `call_center` | `TEST-CALL-CENTER` | Call-center access and role restrictions |
| `finalapprover@test.com` | `final_approver` | `TEST-FINAL` | Final expense approval after first approval |
| `adminfinal@test.com` | `admin`, `final_approver` | `TEST-ADMIN-FINAL` | Both admin and final-approver navigation; approval rules still apply |

Admin and final approver are separate permissions. An admin alone does not grant final approval. Manifest salesman names have not been matched to these test identities, so personal/team deal lists can be empty even when admin All deals has records.

Suggested checks:

1. Sign in and open Reports. Reports read the published database snapshot; opening or filtering does not read Google Sheets.
2. Open All deals, search a booking, and check show/rep/status filters.
3. Open P&L. All shows is consolidated and read-only; select one show to enter its costs.
4. Sign in as a rep, open Expenses, save a line, attach a receipt, leave and reopen the week, then submit. A week with expense lines requires a stored receipt on every line; the separate no-expenses declaration needs none.
5. Check first approval and then final approval with the appropriate accounts.

Automated checks must not file, approve, return, or pay reports on these walkthrough accounts. Use a separate disposable fixture and remove its submission, items, receipts, approval history, and payment afterward, including when the check fails.

Reference figures recorded during development: **287 written deals**, **$2,110,817.05** in written sale prices, and **24 loaded show tabs**. These are reconciliation references, not collected revenue. Statuses, notes, and expenses are shared persistent development data; test edits can affect the next person's walkthrough.

## Current behavior and limits

- **Reports:** published snapshot, show/YTD/rep/team filters, cleaned rep-name choices, YES/POP/NQ reason breakdowns, and source-data exceptions. Equal split credit explains why a rep's credited deal total can be lower than their booking count. Sync reads every rep's bookings from the CrewHub Master Manifest Monday at 3:00 AM America/Chicago, including daylight saving time, and publishes saved report snapshots from that source. Admins can still run that sync. A failed sync keeps the last published snapshot. On crewhub-dev, `MANIFEST_SOURCE=development-master` reads the Google Master tab, replaces `master_manifest`, then imports deals and publishes snapshots through the master path. Set `MANIFEST_SOURCE=google` only to fall back to the cloned test spreadsheet.
- **Bookings:** admin and support see every rep's bookings from the master manifest on the website (**Bookings**) and in the app (Numbers → **Bookings**), filtered by date window, rep, event, status, and search. The list reads the database directly, so it is as current as the sheet push into `master_manifest` (about every 10 minutes).
- **Deals:** imported records, office status, and attributed notes. Employee matching and confirmed road-team setup remain incomplete.
- **P&L demo rule:** “We Got Paid” is the full sale price of each booking currently marked **Paid in Full**, counted once regardless of rep splits. Canceled bookings do not contribute. It is a demo revenue rule, not a bank-reconciled receipt ledger.
- **P&L costs:** commissions, hotels, flights, venues, marketing, dialer, and supplies are entered separately. Blank means missing; entered zero is confirmed zero. Total expenses and profit/loss stay incomplete until all categories are entered. Weekly expenses, travel, and calculated commissions are not automatically added again.
- **Expenses:** Saturday–Friday weeks in America/Chicago. The on-time deadline is Friday 5:00 PM Central. A later filing is late and still accepted. Reminders stay five civil days after Friday, and the lock stays twelve. Support or an admin gives first approval. Mike gives final approval. A new receipt is a PDF, JPG, or PNG of at most 10 MB. A submitted form and its receipts cannot be edited. Additional expenses, including expenses in the same week, are a separate form.
- **Native screens:** scheduling, travel viewing, help desk, pay-document viewing, time off, account, Numbers, Expenses, P&L, and admin People/Teams/Activity/Errors. Paystub upload and trip creation/editing still open the website. Commission preparation and rep performance reports remain unfinished.
- **Coverage:** Master Copy and four tabs without booking IDs remain outside the report. The loaded snapshot is not a guarantee that every manifest tab/row is covered.
- **Verification:** automated checks and bundle exports were reported during development. Android phone testing has started; full Android, iPhone, and iPad acceptance testing is still pending. The recent crypto and Android notification-channel fixes are in this branch; passing a bundle export alone does not prove they work on a device.
- **Push:** use Expo Go for screen testing. Remote push delivery needs a configured development/standalone build and credentials. The committed EAS project ID is blank; this is not a ready-to-submit store build.

## Checks

From the repository root:

```sh
npm --prefix app run typecheck
npm --prefix app run lint
npm --prefix app run test:numbers
npm --prefix web run build
```

`test:numbers` runs deal, report, manifest, expense, and P&L calculation/validation suites. The web build includes its TypeScript check.

Additional local integration checks:

```sh
npm --prefix app exec -- playwright install chromium
npm --prefix app run test:integration
```

That integration command uses fixture exports, not hosted crewhub-dev data; it does not prove that a phone or the hosted backend works. `test:integration:local` is a separate local database/container workflow. See the scripts before running it.

## Repository map and backend notes

| Path | Purpose |
| --- | --- |
| `app/src/app/` | Active Expo Router screens and navigation |
| `app/src/numbers/` | Reused Numbers components, loaders, calculations, tests, and historical source |
| `web/src/` | Separate Vite admin website |
| `shared/` | Shared permissions/profile helpers |
| `supabase/migrations/` | Active combined database migration chain, in filename order |
| `supabase/functions/` | Operations server functions |
| `app/src/numbers/supabase/functions/` | Numbers/manifest function source; deployment configuration is separate from starting npm |
| `tests/` | Database and integration checks |

**Do not apply `app/src/numbers/supabase/migrations/` to the combined database.** Those are historical source migrations. The active combined chain is the root `supabase/migrations/`, currently through `20261209190000_deal_correction_team_lead_approval.sql` (after master-manifest, office corrections, CXL default, booking-id correction, and team-lead approval).

### Master manifest

The **CrewHub Master Manifest** Google Sheet combines every rep's manifest (Tabatha, Dan, Bo, Robert, Will, Mike W). Its Apps Script reads each rep's event tabs about every 10 minutes and sends each booking to the `master_manifest` table with the service role. Rows of a show that disappear from the sheet are removed; shows outside the sheet's date window stay as history.

- `manifest-sync` and the admin sync/import/preview/pay-save on `manifest-preview` read `master_manifest` by default. On crewhub-dev, set `MANIFEST_SOURCE=development-master` so Monday sync and admin sync/import read the Google Master tab (`1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI`, tab `Master`, sheet `1242702639`), replace `master_manifest`, then import written deals and publish snapshots. Pay list and pay-input saves then resolve bookings from `master_manifest` and store office deed/bonus flags in `manifest_pay_*`; period totals still use office payment confirmations on deals. Blank booking IDs are allowed; non-blank IDs stay unique. Set `MANIFEST_SOURCE=google` only to fall back to the single cloned spreadsheet. An admin can also send `{ "action": "preview-development-master" }` for a read-only Google Master preview. Deno deploys resolve `@crewhub/lib/` through `supabase/functions/import_map.json` (no repo-root `lib` symlink). Do not set `development-master` on production.
- The verified show catalog is every dated show in `master_manifest` plus the original cloned-manifest shows the master does not hold.
- Deploy order: apply migrations through `20261208200000_remove_pending_deal_status.sql`, deploy `manifest-sync` and `manifest-preview`, then turn on the sheet's Supabase push (project URL in its Settings tab, service-role key through **Master Manifest → Set Supabase key**) and run **Backfill history to Supabase** until it reports finished.
- The sheet script is kept in `tools/master-manifest-sheet/Code.gs` (paste it into the sheet's Extensions → Apps Script after changes).
- Checks: `npm --prefix app run test:numbers:master`, and `tests/master-manifest-tests.sql` on a local database after the migrations.

For a new backend, migrations alone do not populate the manifest, publish a snapshot, create test identities, or configure external credentials. Coordinate that setup separately. For the existing crewhub-dev demo, use its already configured backend; `npm start` only starts Metro.

[START_HERE.md](START_HERE.md) points to this quick start. [DEMO.md](DEMO.md) preserves the earlier integration log. [SETUP.md](SETUP.md), [app/APP-SETUP.md](app/APP-SETUP.md), and [DATA-TRANSFER.md](DATA-TRANSFER.md) contain earlier setup/deployment material; do not treat their older feature lists or partial migration steps as the current demo checklist.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| `ENOENT ... package.json` at the root | Use `npm --prefix app ...` or `npm --prefix web ...` as above. |
| QR link asks for a missing custom app | Restart with `npm --prefix app start -- --go -c`. |
| CrewHub splash stays on screen | Check Metro for a bundle request and errors. Fully close Expo Go and reconnect to the current printed URL. Do not assume a silent splash means a passing test. |
| LAN URL will not open | Check same-network reachability, device local-network permission, and computer firewall. Use the current Metro URL, not an old screenshot. |
| Connection/setup message | Copy the supplied development connection settings into the local environment files and restart the affected dev server. |
| Missing function/table or denied access | Confirm crewhub-dev, the signed-in account's server roles, and the active migration chain; do not bypass permissions or point at production. |
| Reports show missing coverage or unmatched reps | These are source/mapping limitations; do not fabricate rows or match salesmen to test accounts. |
