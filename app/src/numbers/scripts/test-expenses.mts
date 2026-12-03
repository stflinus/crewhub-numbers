import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  chicagoCivilDate,
  expenseComplianceFor,
  expenseWeekStanding,
  owedExpenseFridays,
  reportingWeekContaining,
  shiftReportingWeek,
} from '../lib/expense-week.ts';
import {
  EXPENSE_RULES,
  EXPENSE_UNRESOLVED_RULES,
  expenseLinesTotal,
  expensePayerTotal,
  expenseReceiptAttached,
  expenseStatusText,
  expenseSubmissionStatusText,
  interpretExpenseList,
  interpretExpenseSubmission,
  normalizeExpenseAmount,
} from '../lib/parse-expenses.ts';

const friday = reportingWeekContaining('2026-12-04');
assert.deepEqual(friday, { weekStart: '2026-11-28', weekEnd: '2026-12-04' });
assert.deepEqual(reportingWeekContaining('2026-12-02'), friday);
assert.deepEqual(reportingWeekContaining('2026-11-28'), friday);
assert.deepEqual(reportingWeekContaining('2026-11-29'), friday);
assert.deepEqual(reportingWeekContaining('2026-12-05'), { weekStart: '2026-12-05', weekEnd: '2026-12-11' });
assert.deepEqual(shiftReportingWeek(friday.weekStart, 1), { weekStart: '2026-12-05', weekEnd: '2026-12-11' });
assert.equal(chicagoCivilDate(new Date('2026-12-05T04:30:00Z')), '2026-12-04');
assert.equal(chicagoCivilDate(new Date('2026-12-05T06:30:00Z')), '2026-12-05');
assert.equal(reportingWeekContaining(chicagoCivilDate(new Date('2026-12-05T04:30:00Z'))).weekEnd, '2026-12-04');
assert.equal(reportingWeekContaining(chicagoCivilDate(new Date('2026-12-05T06:30:00Z'))).weekStart, '2026-12-05');

assert.equal(
  expenseStatusText('submitted', 'lines'),
  'Submitted. This is not an approved reimbursement.',
);
assert.equal(expenseStatusText('submitted', 'none').includes('approved reimbursement'), true);
assert.equal(expenseStatusText('first_approved', 'lines').includes('not final approval'), true);
assert.equal(expenseStatusText('final_approved', 'lines').includes('Personal lines are the approved reimbursement'), true);
assert.equal(expenseStatusText('final_approved', 'lines').includes('Company-paid lines stay company-paid'), true);
assert.equal(expenseStatusText('final_approved', 'none').includes('no reimbursement'), true);
assert.equal(EXPENSE_RULES.includes('five days'), true);
assert.equal(EXPENSE_RULES.includes('twelve days'), true);
assert.equal(EXPENSE_RULES.includes('stored receipt'), true);
assert.equal(EXPENSE_RULES.includes('cannot include a receipt'), true);
assert.equal(EXPENSE_RULES.includes('first approval and then final approval'), true);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('exact time of day on Friday'), true);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('changed or deleted'), true);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('Access stays unlocked'), false);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('whether a receipt is required'), false);

const due = '2026-12-04';
assert.deepEqual(owedExpenseFridays('2026-12-03'), []);
assert.deepEqual(owedExpenseFridays(due), [due]);
assert.equal(expenseWeekStanding(due, due, 'missing').daysOverdue, 0);
assert.equal(expenseWeekStanding(due, due, 'missing').reminder, false);
assert.equal(expenseWeekStanding(due, due, 'missing').locked, false);
assert.equal(expenseWeekStanding(due, '2026-12-08', 'missing').daysOverdue, 4);
assert.equal(expenseWeekStanding(due, '2026-12-08', 'draft').reminder, false);
assert.equal(expenseWeekStanding(due, '2026-12-09', 'missing').daysOverdue, 5);
assert.equal(expenseWeekStanding(due, '2026-12-09', 'missing').reminder, true);
assert.equal(expenseWeekStanding(due, '2026-12-09', 'missing').locked, false);
assert.equal(expenseWeekStanding(due, '2026-12-15', 'draft').daysOverdue, 11);
assert.equal(expenseWeekStanding(due, '2026-12-15', 'draft').reminder, true);
assert.equal(expenseWeekStanding(due, '2026-12-15', 'draft').locked, false);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'missing').daysOverdue, 12);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'missing').locked, true);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'draft').locked, true);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'submitted').locked, false);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'submitted').reminder, false);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'first_approved').complete, true);
assert.equal(expenseWeekStanding(due, '2026-12-16', 'final_approved').locked, false);
assert.equal(expenseWeekStanding('2026-11-27', '2026-12-16', 'missing').owed, false);
assert.equal(expenseWeekStanding('2026-11-27', '2026-12-16', 'missing').locked, false);
const standing = expenseComplianceFor({ '2026-12-04': 'draft' }, '2026-12-16');
assert.equal(standing.locked, true);
assert.equal(standing.locks[0].weekEnd, '2026-12-04');
assert.equal(standing.locks[0].daysOverdue, 12);
assert.equal(standing.reminders[0].weekEnd, '2026-12-11');
assert.equal(standing.reminders[0].daysOverdue, 5);
const reminded = expenseComplianceFor({}, '2026-12-09');
assert.equal(reminded.locked, false);
assert.equal(reminded.reminders[0].daysOverdue, 5);
const unlocked = expenseComplianceFor({ '2026-12-04': 'submitted' }, '2026-12-16');
assert.equal(unlocked.locked, false);
assert.equal(unlocked.reminders[0].weekEnd, '2026-12-11');
assert.equal(unlocked.reminders[0].daysOverdue, 5);

const submission = interpretExpenseSubmission({
  submissionId: '11111111-1111-4111-8111-111111111111',
  weekStart: '2026-11-28',
  weekEnd: '2026-12-04',
  declaration: 'lines',
  status: 'submitted',
  submittedAt: '2026-12-02T18:00:00Z',
  employeeId: '22222222-2222-4222-8222-222222222222',
  employeeCode: 'TEST-REP',
  contractorName: 'Test Rep',
  reportDate: '2026-12-03',
  location: 'Office',
  signature: 'Test Rep',
  signedOn: '2026-12-03',
  lines: [{
    lineId: '33333333-3333-4333-8333-333333333333',
    payer: 'personal',
    amount: '12.50',
    details: 'Airport parking',
    spentOn: '2026-12-02',
    item: 'Parking',
    showId: null,
    showName: null,
    projectName: 'Office',
    receipts: [{ receiptId: '44444444-4444-4444-8444-444444444444', fileName: 'receipt.png', storagePath: null }],
  }, {
    lineId: '66666666-6666-4666-8666-666666666666',
    payer: 'company',
    amount: '1.00',
    details: 'Booth',
    spentOn: '2026-12-03',
    item: 'Supplies',
    showId: null,
    showName: null,
    projectName: 'Office',
    receipts: [],
  }],
  events: [{
    eventId: '55555555-5555-4555-8555-555555555555',
    action: 'submitted',
    createdAt: '2026-12-02T18:00:00Z',
    actorCode: 'TEST-REP',
  }],
});
assert.equal(
  expenseSubmissionStatusText({ status: 'final_approved', declaration: 'lines', lines: [{ payer: 'company' }] as never }),
  'Final approval recorded. Company-paid lines stay company-paid and are not a reimbursement.',
);
assert.equal(submission.status, 'submitted');
assert.equal(submission.contractorName, 'Test Rep');
assert.equal(submission.signature, 'Test Rep');
assert.equal(expenseReceiptAttached(submission.lines[0].receipts), true);
assert.equal(expenseReceiptAttached(submission.lines[1].receipts), false);
assert.equal(expenseLinesTotal(submission.lines.map((line) => line.amount)), '13.50');
assert.equal(expensePayerTotal(submission.lines, 'personal'), '12.50');
assert.equal(expensePayerTotal(submission.lines, 'company'), '1.00');
assert.equal(normalizeExpenseAmount('12.5'), '12.50');
assert.equal(normalizeExpenseAmount('0'), null);
assert.equal(submission.lines[0].receipts[0].storagePath, null);
assert.equal(interpretExpenseList([submission]).length, 1);
assert.throws(() => interpretExpenseSubmission({ ...submission, status: 'approved' }), /expense status/);

const migration = fs.readFileSync(new URL('../../../../supabase/migrations/20261203060000_weekly_expenses.sql', import.meta.url), 'utf8');
assert.equal(migration.includes("status = 'submitted'"), true);
assert.equal(migration.includes("v_row.status <> 'submitted'"), true);
assert.equal(migration.includes("v_row.status <> 'first_approved'"), true);
assert.equal(migration.includes('expense.final_approve'), true);
assert.equal(migration.includes("bucket_id = 'receipts'"), true);
assert.equal(migration.includes('for update'), false);
assert.equal(migration.includes('for delete'), false);
assert.equal(/create table public\.\w*(lock|reminder)/i.test(migration), false);

const page = fs.readFileSync(new URL('../../../../web/src/pages/Expenses.tsx', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../../../../web/src/App.tsx', import.meta.url), 'utf8');
const nav = fs.readFileSync(new URL('../../../../web/src/components/Layout.tsx', import.meta.url), 'utf8');
assert.equal(page.includes('{EXPENSE_RULES}'), true);
assert.equal(page.includes('{EXPENSE_UNRESOLVED_RULES}'), true);
assert.equal(page.includes('No expenses this week'), true);
assert.equal(page.includes('cannot include a receipt'), true);
assert.equal(page.includes('Access locked'), true);
assert.equal(page.includes('Contractor name'), true);
assert.equal(page.includes('Receipt attached'), true);
assert.equal(page.includes('Contractor signature'), true);
assert.equal(page.includes('This is not an approved reimbursement.'), true);
assert.equal(migration.includes('report_date'), false);
const formMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261203080000_expense_reimbursement_form.sql', import.meta.url), 'utf8');
assert.equal(formMigration.includes('report_date'), true);
assert.equal(formMigration.includes('signed_on'), true);
assert.equal(formMigration.includes('spent_on'), true);
assert.equal(formMigration.includes("payer not in ('company', 'personal')"), true);
assert.equal(formMigration.includes('the signature date cannot be in the future'), true);
assert.equal(formMigration.includes('min('), false);
assert.equal(formMigration.includes('select count(*) into v_matches'), true);
const deadlineMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261203090000_expense_due_dates.sql', import.meta.url), 'utf8');
assert.equal(deadlineMigration.includes('each expense needs a supporting receipt'), true);
assert.equal(deadlineMigration.includes('a week with no expenses cannot include a receipt'), true);
assert.equal(deadlineMigration.includes("date '2026-12-04'"), true);
assert.equal(deadlineMigration.includes('v_days >= 5'), true);
assert.equal(deadlineMigration.includes('v_days >= 12'), true);
assert.equal(/create table public\.\w*(lock|reminder)/i.test(deadlineMigration), false);
assert.equal(deadlineMigration.includes('17:00'), false);
assert.equal(page.includes('exact time of day'), false);
assert.equal(page.includes('First approval'), true);
assert.equal(page.includes('Final approval'), true);
assert.equal(app.includes('path="expenses"'), true);
assert.equal(nav.includes("to: '/expenses'"), true);
assert.equal(nav.includes("label: 'Expenses'"), true);

const mobile = fs.readFileSync(new URL('../app/(app)/expenses.tsx', import.meta.url), 'utf8');
const expenseHome = fs.readFileSync(new URL('../components/expense-home.tsx', import.meta.url), 'utf8');
assert.equal(mobile.includes('ExpenseHome'), true);
assert.equal(mobile.includes('expenseSubmissionPlaceholder'), false);
assert.equal(expenseHome.includes('Contractor name'), true);
assert.equal(expenseHome.includes('Receipt attached'), true);
assert.equal(expenseHome.includes('No expenses this week'), true);
assert.equal(expenseHome.includes('cannot include a receipt'), true);
assert.equal(expenseHome.includes('{EXPENSE_RULES}'), true);
assert.equal(expenseHome.includes('Access locked'), true);
assert.equal(expenseHome.includes("from 'expo-crypto'"), true);
assert.equal(expenseHome.includes('Crypto.randomUUID()'), true);
assert.equal(expenseHome.includes('crypto.randomUUID'), false);
const receiptFiles = fs.readFileSync(new URL('../lib/expense-files.ts', import.meta.url), 'utf8');
assert.equal(receiptFiles.includes("from 'expo-crypto'"), true);
assert.equal(receiptFiles.includes('Crypto.randomUUID()'), true);
assert.equal(receiptFiles.includes('crypto.randomUUID'), false);
const dealStatus = fs.readFileSync(new URL('../lib/set-deal-status.ts', import.meta.url), 'utf8');
assert.equal(dealStatus.includes('crypto'), false);
assert.equal(page.includes('crypto.randomUUID()'), true);
const push = fs.readFileSync(new URL('../../lib/push.ts', import.meta.url), 'utf8');
assert.equal(push.includes('setNotificationChannelAsync'), true);
assert.equal(push.includes('vibrationPattern'), false);
assert.equal(push.includes('lightColor'), false);
assert.equal(push.includes("sound:"), false);
assert.equal(push.includes('enableVibrate: true'), true);
assert.equal(push.includes('AndroidImportance.HIGH'), true);
assert.equal(push.includes('notification channel setup failed'), true);
assert.equal(push.includes("p_area: 'app/notifications/channel'"), true);

console.log('expense tests passed');
