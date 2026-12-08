> **Existing development demo:** start with [README.md](README.md#quick-start), using the already configured **crewhub-dev** backend. This older guide covers initial provisioning and deployment, not the current npm walkthrough. Its Node recommendation and enumerated migration steps predate this branch. A fresh combined backend requires the complete active root `supabase/migrations/` chain in filename order, through `20261203090000_expense_due_dates.sql`, plus separate function/credential/data setup. Do not rerun provisioning against an existing shared project just to launch the app.

# CrewHub — Setup Guide

Follow these steps in order. Expect about 1–2 hours the first time. Everything is set up
under **company** accounts — use a company email address for each sign-up.

You'll need: a computer with **Node.js 20 or newer** (https://nodejs.org), this project
folder, and access to the company's domain DNS (Namecheap) if you want a custom address
such as `crew.yourcompany.com`.

---

## 1. Create the Supabase project (database, logins, file storage)

1. Go to https://supabase.com and sign up with a **company** email.
2. Create an **organization** for the company and choose the **Pro** plan.
   - Pro is from $25/month and includes one small project.
   - The Free plan is fine for trying it out, but Free projects are **paused after 1 week of
     inactivity** and have no automatic backups — don't run the business on it.
3. Click **New project**:
   - Name: `crewhub`
   - Database password: generate one and **save it in the company password manager**.
   - Region: the US region closest to you (e.g. *East US (Ohio)* or *Central US*).
4. Wait for it to finish (a minute or two).

## 2. Create the database

1. In the project, open **SQL Editor → New query**.
2. Open `supabase/migrations/20261124000001_schema.sql` from this folder, copy everything,
   paste it in, and click **Run**. It should say *Success*.
3. New query again: paste `supabase/migrations/20261124000002_storage.sql` and **Run**.
4. New query again: paste `supabase/migrations/20261124000003_grants.sql` and **Run**.
5. New query again: paste `supabase/migrations/20261125000001_help_desk.sql` and **Run** (Help Desk + phone app).
6. Then, in filename order, run `supabase/migrations/20261202140000_extend_app_role.sql`,
   `20261202140100_shared_foundation.sql`, and `20261202160000_numbers_on_shared_schema.sql`.
   The phone app expects these. It does not fall back to a second database when they are missing.
   Do not apply the historical files under `app/src/numbers/supabase/migrations/` to this project.

This creates every table, the access rules (who can see what), the activity log, notifications,
and the two private file storage areas (pay documents and trip documents).

## 3. Lock down sign-in

In **Authentication**:

1. **Sign In / Providers**
   - **Allow new users to sign up: OFF.** (Only admins add people. This is important.)
   - Email provider: **ON**. Confirm email: ON.
2. **URL Configuration**
   - **Site URL:** the address the app will live at, e.g. `https://crew.yourcompany.com`
   - **Redirect URLs:** add `https://crew.yourcompany.com/set-password`
3. **Emails → SMTP Settings** — turn on **custom SMTP** and use a company mailbox
   (for Namecheap Private Email: host `mail.privateemail.com`, port `465`, the mailbox address
   and its password). Supabase's built-in email is only meant for testing and is heavily
   rate-limited, so invites and password resets may not arrive without this.
4. **Emails → Templates** (optional): change the wording of the *Invite user* and
   *Reset password* emails to mention CrewHub and the company.

## 4. Build the app

1. Find your keys: **Project Settings → API**. You need the **Project URL** and the
   **anon public** key. (Never put the *service_role* key in the app.)
2. In the `web` folder, copy `.env.example` to a new file named `.env` and fill in:
   ```
   VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
3. Open a terminal in the `web` folder and run:
   ```
   npm install
   npm run build
   ```
   This creates a `web/dist` folder — that folder **is** the website.

To change the app's name, edit `web/src/config.ts`, `web/index.html` and
`web/public/manifest.webmanifest`, then build again.

## 5. Put the website online

Pick one:

**Option A — Cloudflare Pages (free, recommended).**
Create a company Cloudflare account → Workers & Pages → Create → Pages → *Upload assets* →
upload the contents of `web/dist`. Then *Custom domains* → add `crew.yourcompany.com` and
follow the DNS instructions (add the CNAME record in Namecheap). The security headers and page
routing are already set by the `_headers` and `_redirects` files in `dist`. The build does not
create `404.html`: Cloudflare Pages would serve that file with HTTP 404 for addresses such as
`/expenses`, even though `_redirects` asks for a 200 rewrite to `index.html`.

**Option B — Namecheap shared hosting.**
In cPanel create a subdomain (e.g. `crew.yourcompany.com`), turn on SSL for it
(AutoSSL / Let's Encrypt), and upload the **contents** of `web/dist` (including the hidden
`.htaccess` file) into the subdomain's folder. `.htaccess` handles HTTPS, page addresses and
security headers.

**Option C — GitHub Pages (good for testing).**
The repo includes `.github/workflows/deploy-pages.yml`. In the repo on github.com add two secrets
(Settings → Secrets and variables → Actions): `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then
Settings → Pages → Source: **GitHub Actions**. Every push to `main` publishes the app at
`https://YOUR-USERNAME.github.io/REPO-NAME/`. GitHub Pages uses `404.html` for unknown addresses,
so copy `dist/index.html` to `dist/404.html` only for that upload. Do not include that copy in a
Cloudflare Pages upload. For that address use Site URL
`https://YOUR-USERNAME.github.io/REPO-NAME/` and Redirect URL `https://YOUR-USERNAME.github.io/REPO-NAME/set-password`
in step 3. (GitHub Pages ignores the `_headers` file, so use Option A or B for the real launch.)

Whichever you choose, make sure the address matches the **Site URL** from step 3.

If you put Supabase on a custom domain later, add that domain to `connect-src` in
`web/public/_headers` and `web/public/.htaccess`.

## 6. Server functions (invites, disabling accounts)

These run on Supabase and use the secret service key, which never reaches the browser.

In a terminal in the **project root** (the folder containing `supabase/`):

```
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF        (the xxxxxxxx part of the URL)
npx supabase secrets set APP_URL=https://crew.yourcompany.com
npx supabase functions deploy manage-account
```

`APP_URL` is required. Without it the function refuses the request and does not allow every website to call it. Without this deploy, **Add person → send setup email**, **Disable account** and **Delete person** will not work.

## 7. Reminders and push notifications (phones / desktops)

1. Create push keys (run anywhere):
   ```
   npx web-push generate-vapid-keys
   ```
2. Save them as secrets, plus a random password for the scheduler:
   ```
   npx supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:it@yourcompany.com
   npx supabase secrets set CRON_SECRET=make-up-a-long-random-string
   npx supabase functions deploy scheduled --no-verify-jwt
   ```
   The scheduler has no user token, so JWT verification stays off. `CRON_SECRET` is required. A missing or wrong `x-cron-secret` is refused.
3. Add the **public** key to `web/.env` as `VITE_VAPID_PUBLIC_KEY=...`, build again (step 4)
   and re-upload `dist` (step 5).
4. Schedule it: **Database → Extensions** → enable **pg_cron** and **pg_net**. Then in the
   SQL Editor run (fill in your project ref and the CRON_SECRET):
   ```sql
   select cron.schedule('crewhub-every-5-min', '*/5 * * * *', $$
     select net.http_post(
       url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/scheduled',
       headers := jsonb_build_object('x-cron-secret', 'YOUR-CRON-SECRET', 'Content-Type', 'application/json'),
       body := '{}'::jsonb
     );
   $$);
   ```
The manifest sync is separate from that reminder job. Migration `20261207170000_manifest_weekly_sync.sql` schedules `crewhub-manifest-monday` for Monday 3:00 AM America/Chicago. The database clock is UTC, so the job is offered at both 08:00 and 09:00 UTC and runs only when the Chicago time is Monday 03:00. It calls `manifest-sync` with the server-side `CRON_SECRET`. Deploy that function with JWT verification off. The admin sync button stays on `manifest-preview` and uses the signed-in admin.

Each person turns notifications on for their own device under **Account → Turn on
notifications**. On iPhone they must first add the app to the Home Screen
(Share → Add to Home Screen) and open it from there.

## 8. Create the first administrator

1. SQL Editor → run (with your real name and email):
   ```sql
   insert into public.people (full_name, email, role, account_status)
   values ('Your Name', 'you@yourcompany.com', 'admin', 'invited');
   ```
2. **Authentication → Users → Add user → Send invitation** to that same email.
3. Open the email, click the link, choose a password. You're in as an administrator.

From now on, add everyone else from the **People** page in the app — it emails them a setup link.

## 9. Before going live — checklist

- [ ] Sign-ups are OFF (step 3).
- [ ] Custom SMTP works: add a test person and confirm the setup email arrives.
- [ ] Log in as a test **Rep** and confirm they see only their own paystubs, their team's trips,
      and no People / Teams / Activity / Errors pages.
- [ ] Open a paystub, copy the address of the new tab, paste it in a private window — it must
      not open (links are never shareable).
- [ ] Keep the number of administrators small (the People page warns above 3).
- [ ] **Authentication → Multi-Factor**: consider enabling MFA for administrators.
- [ ] **Database → Backups**: confirm daily backups are on (included with Pro).

## Updating the app later

Change code → `npm run build` in `web` → re-upload `dist`. Database changes go in a new file in
`supabase/migrations/` and are run in the SQL Editor.
