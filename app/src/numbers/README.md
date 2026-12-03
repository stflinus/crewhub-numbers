# Embedded Numbers module

Imported from `stflinus/crewhub-numbers` at `416c64c12aa8c2bca0c9fbf81cdbdb2c2bc72b0b`.

`app/` contains screen implementations. Expo Router registers them through the thin route exports in `src/app/numbers/`; components, helpers and server files here are not routes.

The phone app uses one Supabase project and one session (`crewhub-session`). Numbers reads that shared client. `crewhub-numbers-session` is removed and is not restored. A person without an explicit Numbers employee code can still use scheduling; Numbers explains that the code has to be linked and does not invent one.

`supabase/` keeps the original Numbers project migrations and checks. Do not apply that historical set to the operations database. The adapted Numbers schema is `supabase/migrations/20261202160000_numbers_on_shared_schema.sql`. Admin does not grant final approval.

Run the application and its checks from the containing `app/` package. `npm run test:numbers` runs all three imported regression suites. See the repository's `DEMO.md` for setup and integration limits.
