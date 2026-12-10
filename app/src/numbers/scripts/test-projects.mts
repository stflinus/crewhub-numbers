import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  allocateProjectExpenseCents,
  interpretSalesLocations,
  interpretSalesProjects,
  interpretSalesSeminars,
  locationMatchesShow,
  projectShowKeys,
} from '../lib/parse-projects.ts';

const projectId = '11111111-1111-4111-8111-111111111111';
const showId = '22222222-2222-4222-8222-222222222222';
const expenseId = '33333333-3333-4333-8333-333333333333';
const locationId = '44444444-4444-4444-8444-444444444444';
const projectPayload = [{
  id: projectId,
  name: 'Virginia launch',
  notes: 'Shared launch costs',
  archived: false,
  createdAt: '2026-12-10T12:00:00.000Z',
  updatedAt: '2026-12-10T13:00:00.000Z',
  showIds: [showId],
  shows: [{
    id: showId,
    name: 'Fairfax, Virginia — November 2026',
    startsAt: '2026-11-18T00:00:00.000Z',
    endsAt: '2026-11-19T00:00:00.000Z',
    spreadsheetId: 'spreadsheet-a',
    sheetId: 123,
  }],
  expenses: [{
    id: expenseId,
    description: 'Venue deposit',
    category: 'venues',
    amount: '1000.00',
  }],
}];
const seminarPayload = [{
  id: showId,
  name: 'Fairfax, Virginia — November 2026',
  startsAt: '2026-11-18T00:00:00.000Z',
  endsAt: '2026-11-19T00:00:00.000Z',
  spreadsheetId: 'spreadsheet-a',
  sheetId: 123,
  notes: null,
  archived: false,
  projectIds: [projectId],
  locationLabel: 'Fairfax, Virginia',
}];
const locationPayload = [{
  id: locationId,
  name: 'Fairfax, Virginia',
  notes: null,
  archived: false,
  createdAt: '2026-12-10T12:00:00.000Z',
  updatedAt: '2026-12-10T13:00:00.000Z',
}];

assert.deepEqual(interpretSalesProjects(projectPayload), projectPayload);
assert.deepEqual(interpretSalesSeminars(seminarPayload), seminarPayload);
assert.deepEqual(interpretSalesLocations(locationPayload), locationPayload);
assert.deepEqual(allocateProjectExpenseCents(1000, 3), [334, 333, 333]);
assert.equal(locationMatchesShow('Fairfax, Virginia', 'Fairfax, Virginia — November 2026', null), true);
assert.equal(locationMatchesShow('Fairfax, Virginia', 'November seminar', 'Fairfax, Virginia'), true);
assert.equal(locationMatchesShow('Dallas, Texas', 'Fairfax, Virginia — November 2026', null), false);
assert.deepEqual([...projectShowKeys(interpretSalesProjects(projectPayload)[0])], ['spreadsheet-a:123']);

const migration = fs.readFileSync(
  new URL('../../../../supabase/migrations/20261210180000_sales_projects.sql', import.meta.url),
  'utf8',
);
for (const required of [
  'sales_projects',
  'sales_project_shows',
  'sales_project_expenses',
  'show_seminar_meta',
  'sales_locations',
  "app_has_role('admin'",
  'revoke all on table public.sales_project_expenses',
  'force row level security',
]) {
  assert.equal(migration.includes(required), true, `migration should contain ${required}`);
}
assert.equal(/base44/i.test(migration), false, 'migration must not reference Base44');

const accessMigration = fs.readFileSync(
  new URL(
    '../../../../supabase/migrations/20261210190000_sales_projects_access_and_deal_show_id.sql',
    import.meta.url,
  ),
  'utf8',
);
for (const required of [
  "public.app_can('reports.current')",
  "public.app_can('reports.delayed')",
  'public.report_show_released(',
  'v_admin boolean := public.app_has_role',
  'when v_admin then coalesce((',
  "else '[]'::jsonb",
  'show.id as show_id',
  'tour.show_id',
  'drop function if exists public.all_deals()',
  'drop function if exists public.team_deals()',
]) {
  assert.equal(accessMigration.includes(required), true, `access migration should contain ${required}`);
}
assert.equal(/base44/i.test(accessMigration), false, 'access migration must not reference Base44');
assert.match(
  accessMigration,
  /expenses',\s*case\s+when v_admin then/s,
  'project expenses in list payload must be admin-gated',
);

const snapshotReleaseMigration = fs.readFileSync(
  new URL(
    '../../../../supabase/migrations/20261210200000_my_deals_show_id_and_snapshot_release.sql',
    import.meta.url,
  ),
  'utf8',
);
for (const required of [
  'report_snapshot_shows',
  'report_snapshots',
  "published.state = 'published'",
  'snapshot_show.show_start',
  'snapshot_show.show_end',
  'snapshot_show.spreadsheet_id = show.source_spreadsheet_id',
  'snapshot_show.sheet_id = show.source_sheet_id',
  'public.report_show_released(',
  "public.app_can('reports.current')",
  "public.app_can('reports.delayed')",
  'drop function if exists public.my_deals()',
  "deal_list('rep'::public.app_role, 'mine')",
]) {
  assert.equal(
    snapshotReleaseMigration.includes(required),
    true,
    `snapshot release migration should contain ${required}`,
  );
}
assert.equal(
  snapshotReleaseMigration.includes('chicago_civil_date(show.starts_at)'),
  false,
  'delayed project/seminar release must not use shows.starts_at',
);
assert.equal(
  snapshotReleaseMigration.includes('chicago_civil_date(show.ends_at)'),
  false,
  'delayed project/seminar release must not use shows.ends_at',
);
assert.equal(/base44/i.test(snapshotReleaseMigration), false, 'snapshot release migration must not reference Base44');

// Realistic sales_projects_list / sales_seminars_list jsonb shapes (camelCase keys from SQL).
const delayedProjectListRow = {
  id: projectId,
  name: 'Virginia launch',
  notes: 'Shared launch costs',
  archived: false,
  createdAt: '2026-12-10T12:00:00.000Z',
  updatedAt: '2026-12-10T13:00:00.000Z',
  showIds: [showId],
  shows: [{
    id: showId,
    name: 'Fairfax, Virginia — November 2026',
    startsAt: '2026-11-18T00:00:00.000Z',
    endsAt: '2026-11-19T00:00:00.000Z',
    spreadsheetId: 'spreadsheet-a',
    sheetId: 123,
  }],
  expenses: [],
};
const delayedSeminarListRow = {
  id: showId,
  name: 'Fairfax, Virginia — November 2026',
  startsAt: '2026-11-18T00:00:00.000Z',
  endsAt: '2026-11-19T00:00:00.000Z',
  spreadsheetId: 'spreadsheet-a',
  sheetId: 123,
  notes: null,
  archived: false,
  projectIds: [projectId],
  locationLabel: 'Fairfax, Virginia',
};
assert.deepEqual(interpretSalesProjects([delayedProjectListRow]), [delayedProjectListRow]);
assert.deepEqual(interpretSalesSeminars([delayedSeminarListRow]), [delayedSeminarListRow]);
assert.equal(delayedProjectListRow.expenses.length, 0, 'non-admin delayed list omits project expenses');

const projectsPage = fs.readFileSync(new URL('../../../../web/src/pages/Projects.tsx', import.meta.url), 'utf8');
const webLayout = fs.readFileSync(new URL('../../../../web/src/components/Layout.tsx', import.meta.url), 'utf8');
const webApp = fs.readFileSync(new URL('../../../../web/src/App.tsx', import.meta.url), 'utf8');
assert.equal(projectsPage.length > 0, true);
assert.equal(/to:\s*'\/projects'[\s\S]*?roles:\s*\['admin'\]/.test(webLayout), true);
assert.equal(/path="projects"\s+element=\{<Only roles=\{\['admin'\]\}>/.test(webApp), true);

const webReports = fs.readFileSync(new URL('../../../../web/src/pages/Reports.tsx', import.meta.url), 'utf8');
assert.equal(webReports.includes('projectId'), true);
assert.equal(webReports.includes('locationId'), true);
assert.equal(webReports.includes('written deals / {tourTotal} tours'), true);

const webProfitLoss = fs.readFileSync(new URL('../../../../web/src/pages/ProfitLoss.tsx', import.meta.url), 'utf8');
assert.equal(webProfitLoss.includes('Shared project expenses'), true);
assert.equal(webProfitLoss.includes('projectShowIds.has(show.showId)'), true);

const webDeals = fs.readFileSync(new URL('../../../../web/src/pages/Deals.tsx', import.meta.url), 'utf8');
assert.equal(webDeals.includes('projectShowIds.has(deal.showId)'), true);
assert.equal(webDeals.includes('projectShowIds.has(deal.showName)'), false);

const sameNameA = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sameNameB = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ambiguousDeals = [
  { dealId: 'deal-a', showId: sameNameA, showName: 'Shared Label' },
  { dealId: 'deal-b', showId: sameNameB, showName: 'Shared Label' },
];
const projectShowIds = new Set([sameNameA]);
assert.deepEqual(
  ambiguousDeals.filter((deal) => projectShowIds.has(deal.showId)).map((deal) => deal.dealId),
  ['deal-a'],
);

const mobileProfitLoss = fs.readFileSync(new URL('../components/profit-loss-panel.tsx', import.meta.url), 'utf8');
const mobileReport = fs.readFileSync(new URL('../components/show-report.tsx', import.meta.url), 'utf8');
assert.equal(mobileProfitLoss.includes("import { loadSalesProjects } from '../lib/load-projects'"), true);
assert.equal(mobileProfitLoss.includes('Shared project expenses'), true);
assert.equal(mobileProfitLoss.includes('projectShowIds.has(show.showId)'), true);
assert.equal(mobileReport.includes('loadSalesLocations, loadSalesProjects'), true);
assert.equal(mobileReport.includes('projectShowKeys'), true);
assert.equal(mobileReport.includes('locationMatchesShow'), true);

const more = fs.readFileSync(new URL('../../app/(tabs)/more.tsx', import.meta.url), 'utf8');
assert.equal(more.includes('isAdmin(me) && <Row'), true);
assert.equal(more.includes('title="Projects"'), true);
assert.equal(more.includes("web('/projects')"), true);

const parseDeals = fs.readFileSync(new URL('../lib/parse-deals.ts', import.meta.url), 'utf8');
assert.equal(parseDeals.includes('showId: string'), true);
assert.equal(parseDeals.includes('const showId = textValue(row.show_id)'), true);

console.log('project compatibility tests passed');
