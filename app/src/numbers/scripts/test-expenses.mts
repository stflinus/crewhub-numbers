import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  chicagoCivilDate,
  expenseComplianceFor,
  expenseEditorWeek,
  expenseWeekStanding,
  filingStatusByWeek,
  oldestOpenExpenseWeek,
  owedExpenseFridays,
  weeksOpenForAnotherForm,
  reportingWeekContaining,
  shiftReportingWeek,
} from '../lib/expense-week.ts';
import {
  expenseReceiptLabel,
  expenseReceiptRowVisible,
  lineIdsForSubmission,
  normalizeExpenseDate,
  prepareExpenseForm,
  reimbursementModelFor,
  syncExpenseRecords,
} from '../lib/expense-form.ts';
import {
  buildReimbursementPdf,
  readReimbursementPdf,
  reimbursementAcroFormSummary,
  reimbursementRowField,
} from '../lib/reimbursement-pdf.ts';
import { reimbursementViewerHtml, reimbursementViewerScript } from '../lib/reimbursement-viewer.ts';
import { cloudflarePagesRoute, cloudflareResponseHeaders } from './cloudflare-pages-headers.ts';
import {
  alreadySubmittedMessage,
  draftSubmissionForWeek,
  filedSubmissionForWeek,
} from '../lib/expense-reminder-actions.ts';
import {
  EXPENSE_RULES,
  EXPENSE_UNRESOLVED_RULES,
  expenseEventLabel,
  expenseLinesTotal,
  expensePayerTotal,
  expenseReceiptAttached,
  expenseStatusText,
  expenseSubmissionStatusText,
  interpretExpenseList,
  interpretExpenseSubmission,
  interpretPaidReimbursements,
  formatExpenseAmount,
  normalizeExpenseAmount,
  type ExpenseSubmission,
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
assert.equal(EXPENSE_RULES.includes('Friday 5:00 PM'), true);
assert.equal(EXPENSE_RULES.includes('cannot be edited'), true);
assert.equal(EXPENSE_RULES.includes('Mike gives final approval'), true);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('exact time of day on Friday'), false);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('changed or deleted'), false);
assert.equal(EXPENSE_UNRESOLVED_RULES.includes('Receipt size'), false);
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
assert.equal(oldestOpenExpenseWeek({}, '2026-12-03'), null);
assert.deepEqual(oldestOpenExpenseWeek({}, '2026-12-04'), friday);
assert.deepEqual(oldestOpenExpenseWeek({ '2026-12-04': 'draft' }, '2026-12-04'), friday);
assert.equal(oldestOpenExpenseWeek({ '2026-12-04': 'submitted' }, '2026-12-04'), null);
assert.equal(oldestOpenExpenseWeek({ '2026-12-04': 'final_approved' }, '2026-12-04'), null);
assert.equal(filingStatusByWeek([
  { weekEnd: '2026-12-04', status: 'submitted' },
  { weekEnd: '2026-12-04', status: 'draft' },
])['2026-12-04'], 'submitted');
assert.equal(oldestOpenExpenseWeek(filingStatusByWeek([
  { weekEnd: '2026-12-04', status: 'submitted' },
  { weekEnd: '2026-12-04', status: 'draft' },
]), '2026-12-07'), null);
assert.deepEqual(weeksOpenForAnotherForm([
  { weekStart: '2026-11-28', weekEnd: '2026-12-04', status: 'submitted' },
], '2026-12-07'), [{ weekStart: '2026-11-28', weekEnd: '2026-12-04' }]);
assert.deepEqual(weeksOpenForAnotherForm([
  { weekStart: '2026-11-28', weekEnd: '2026-12-04', status: 'draft' },
], '2026-12-07'), []);
assert.deepEqual(expenseEditorWeek([
  { weekStart: '2026-11-28', weekEnd: '2026-12-04', status: 'submitted' },
], '2026-12-07', '2026-11-28'), { weekStart: '2026-11-28', weekEnd: '2026-12-04' });
assert.deepEqual(oldestOpenExpenseWeek({ '2026-12-04': 'draft' }, '2026-12-11'), friday);
assert.deepEqual(oldestOpenExpenseWeek({ '2026-12-04': 'submitted' }, '2026-12-11'), { weekStart: '2026-12-05', weekEnd: '2026-12-11' });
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

assert.equal(alreadySubmittedMessage(true, 'Nov 28 – Dec 4'), 'Nov 28 – Dec 4 is already filed. The reminder was cleared.');
assert.equal(
  alreadySubmittedMessage(false, 'Nov 28 – Dec 4'),
  'Nov 28 – Dec 4 is not filed yet. Complete the form below and submit, or declare no expenses.',
);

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
assert.equal(submission.onTime, null);
assert.equal(expenseSubmissionStatusText({ ...submission, onTime: false }).includes('Filed after Friday 5:00 PM Central.'), true);
assert.equal(expenseSubmissionStatusText({ ...submission, onTime: true }).includes('Filed by Friday 5:00 PM Central.'), true);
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
assert.equal(filedSubmissionForWeek([submission], '2026-12-04')?.submissionId, submission.submissionId);
assert.equal(filedSubmissionForWeek([submission], '2026-12-11'), null);
assert.equal(draftSubmissionForWeek([{ ...submission, status: 'draft' } as ExpenseSubmission], '2026-11-28')?.weekStart, '2026-11-28');
assert.equal(draftSubmissionForWeek([submission], '2026-11-28'), null);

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
assert.equal(page.includes('EXPENSE_UNRESOLVED_RULES'), false);
assert.equal(page.includes('Open rules'), false);
assert.equal(page.includes('No expenses this week'), true);
assert.equal(page.includes('No expenses to report'), true);
assert.equal(page.includes('Already submitted'), true);
assert.equal(page.includes('fileNoExpensesDeclaration'), true);
assert.equal(page.includes('verifyAlreadySubmitted'), true);
assert.equal(page.includes('cannot include a receipt'), true);
assert.equal(page.includes('Access locked'), true);
assert.equal(page.includes('Save draft'), true);
assert.equal(page.includes('Open completed form'), true);
assert.equal(page.includes('ExpensePdfFrame'), true);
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
const rulesMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261207160000_expense_reimbursement_rules.sql', import.meta.url), 'utf8');
assert.equal(rulesMigration.includes("time '17:00'"), true);
assert.equal(rulesMigration.includes('drop constraint expense_submissions_one_week'), true);
assert.equal(rulesMigration.includes('expense_submissions_one_draft'), true);
assert.equal(rulesMigration.includes('a submitted reimbursement cannot be edited'), true);
assert.equal(rulesMigration.includes("permission = 'expense.first_approve'"), true);
assert.equal(rulesMigration.includes('v_days >= 5'), false);
assert.equal(rulesMigration.includes('v_days >= 12'), false);
assert.equal(page.includes('exact time of day'), false);
assert.equal(page.includes('File another reimbursement'), true);
assert.equal(page.includes('Friday 5:00 PM'), true);
assert.equal(page.includes('Return for correction'), false);
assert.equal(page.includes('First approval'), true);
assert.equal(page.includes('Final approval'), true);
assert.equal(app.includes('path="expenses"'), true);
assert.equal(nav.includes("to: '/expenses'"), true);
assert.equal(nav.includes("label: 'Expenses'"), true);

const mobile = fs.readFileSync(new URL('../app/(app)/expenses.tsx', import.meta.url), 'utf8');
const expenseHome = fs.readFileSync(new URL('../components/expense-home.tsx', import.meta.url), 'utf8');
const pdfEditor = fs.readFileSync(new URL('../components/expense-pdf-editor.tsx', import.meta.url), 'utf8');
const pdfEditorWeb = fs.readFileSync(new URL('../components/expense-pdf-editor.web.tsx', import.meta.url), 'utf8');
assert.equal(mobile.includes('ExpenseHome'), true);
assert.equal(mobile.includes('expenseSubmissionPlaceholder'), false);
assert.equal(expenseHome.includes('ExpensePdfEditor'), true);
assert.equal(expenseHome.includes('Open rules'), false);
assert.equal(expenseHome.includes('EXPENSE_UNRESOLVED_RULES'), false);
assert.equal(expenseHome.includes('No expenses this week'), true);
assert.equal(expenseHome.includes('No expenses to report'), true);
assert.equal(expenseHome.includes('Already submitted'), true);
assert.equal(expenseHome.includes('fileNoExpensesDeclaration'), true);
assert.equal(expenseHome.includes('cannot include a receipt'), true);
assert.equal(expenseHome.includes('{EXPENSE_RULES}'), true);
assert.equal(expenseHome.includes('Access locked'), true);
assert.equal(expenseHome.includes('Save draft'), true);
assert.equal(expenseHome.includes('>Submit<') || expenseHome.includes('title="Submit"'), true);
assert.equal(expenseHome.includes('File another reimbursement'), true);
assert.equal(expenseHome.includes('Friday 5:00 PM'), true);
assert.equal(expenseHome.includes('Return for correction'), false);
assert.equal(expenseHome.includes('First approval'), true);
assert.equal(expenseHome.includes('Final approval'), true);
assert.equal(expenseHome.includes('crypto.randomUUID'), false);
assert.equal(pdfEditor.includes("from 'expo-crypto'"), true);
assert.equal(pdfEditor.includes('Crypto.randomUUID()'), true);
assert.equal(pdfEditor.includes('crypto.randomUUID'), false);
assert.equal(pdfEditorWeb.includes('Crypto.randomUUID()'), true);
assert.equal(pdfEditorWeb.includes('crypto.randomUUID'), false);
const receiptFiles = fs.readFileSync(new URL('../lib/expense-files.ts', import.meta.url), 'utf8');
assert.equal(receiptFiles.includes("from 'expo-crypto'"), true);
assert.equal(receiptFiles.includes('Crypto.randomUUID()'), true);
assert.equal(receiptFiles.includes('crypto.randomUUID'), false);
const dealStatus = fs.readFileSync(new URL('../lib/set-deal-status.ts', import.meta.url), 'utf8');
assert.equal(dealStatus.includes('crypto'), false);
const pdfFrame = fs.readFileSync(new URL('../../../../web/src/components/ExpensePdfFrame.tsx', import.meta.url), 'utf8');
assert.equal(pdfFrame.includes('crypto.randomUUID()'), true);
assert.equal(page.includes('crypto.randomUUID'), false);
const push = fs.readFileSync(new URL('../../lib/push.ts', import.meta.url), 'utf8');
assert.equal(push.includes('setNotificationChannelAsync'), true);
assert.equal(push.includes('vibrationPattern'), false);
assert.equal(push.includes('lightColor'), false);
assert.equal(push.includes("sound:"), false);
assert.equal(push.includes('enableVibrate: true'), true);
assert.equal(push.includes('AndroidImportance.HIGH'), true);
assert.equal(push.includes('notification channel setup failed'), true);
assert.equal(push.includes("p_area: 'app/notifications/channel'"), true);

const formBytes = await buildReimbursementPdf({
  contractorName: 'Test Rep',
  reportDate: '2026-12-03',
  location: 'Office',
  signature: 'Test Rep',
  signedOn: '2026-12-03',
  lockAll: false,
  lockRows: false,
  rows: [
    { spentOn: '2026-12-02', item: 'Parking', details: 'Airport parking', amount: '12.50', payer: 'personal', receiptAttached: true },
    { spentOn: '2026-12-03', item: 'Supplies', details: 'Booth', amount: '1.00', payer: 'company', receiptAttached: false },
  ],
});
const formSummary = await reimbursementAcroFormSummary(formBytes);
assert.equal(formSummary.text > 0 && formSummary.checkboxes === 15 && formSummary.dropdowns === 15, true);
assert.equal(formSummary.readOnlyReceipt, true);
assert.equal(formSummary.readOnlyTotal, true);
assert.equal(formSummary.readOnlyContractor, true);
assert.equal(formSummary.readOnlySignature, true);
assert.equal(formSummary.editableItem, true);
assert.equal(formSummary.pageCount, 1);
assert.ok(formSummary.lowestWidget > 36);
const formRead = await readReimbursementPdf(formBytes);
assert.equal(formRead.contractorName, 'Test Rep');
assert.equal(formRead.rows[0].item, 'Parking');
assert.equal(formRead.total, '13.50');
assert.equal(formRead.rows[0].receiptAttached, true);
assert.equal(formRead.rows[1].payer, 'personal');
assert.equal(formRead.rows[1].receiptAttached, false);
const blankBytes = await buildReimbursementPdf(reimbursementModelFor({
  contractorName: 'Account Name',
  submission: null,
  lockAll: false,
}));
const blankRead = await readReimbursementPdf(blankBytes);
assert.equal(blankRead.contractorName, 'Account Name');
assert.equal(blankRead.reportDate, '');
assert.equal(blankRead.location, '');
assert.equal(blankRead.signature, '');
assert.equal(blankRead.signedOn, '');
assert.equal(blankRead.total, '');
assert.equal(blankRead.rows.every((row) => row.spentOn === '' && row.item === '' && row.amount === ''), true);
assert.equal(submission.formContractorName, null);
const restored = reimbursementModelFor({ contractorName: 'Account Name', submission, lockAll: true });
assert.equal(restored.contractorName, 'Account Name');
assert.equal(restored.reportDate, '2026-12-03');
assert.equal(restored.signature, 'Test Rep');
assert.equal(restored.rows[0].item, 'Parking');
assert.equal(restored.rows.some((row) => row.item === 'Supplies'), false);
const cleared = reimbursementModelFor({
  contractorName: 'Account Name',
  submission: { ...submission, formContractorName: '', reportDate: null, location: null, signature: null, signedOn: null },
  lockAll: false,
});
assert.equal(cleared.contractorName, 'Account Name');
assert.equal(cleared.reportDate, '');
assert.equal(cleared.signature, '');
const ids = lineIdsForSubmission(submission, 15);
assert.equal(ids[0], '33333333-3333-4333-8333-333333333333');
assert.equal(ids.includes('66666666-6666-4666-8666-666666666666'), false);
assert.equal(expenseReceiptLabel(0, ''), 'Line 1.');
assert.equal(expenseReceiptLabel(0, 'Airport parking'), 'Line 1 — Airport parking.');
assert.equal(expenseReceiptRowVisible(null, false, false), false);
assert.equal(expenseReceiptRowVisible(null, true, false), true);
assert.equal(expenseReceiptRowVisible(false, true, false), false);
assert.equal(expenseReceiptRowVisible(false, false, true), true);
assert.equal(expenseReceiptRowVisible(true, false, false), true);
assert.equal(formatExpenseAmount('4'), '$4.00');
assert.equal(formatExpenseAmount('$1,234.5'), '$1,234.50');
assert.equal(formatExpenseAmount('12.50'), '$12.50');
assert.equal(formatExpenseAmount('abc'), null);
assert.equal(expenseReceiptLabel(1, 'Uber'), 'Line 2 — Uber.');
const lockedBytes = await buildReimbursementPdf({
  contractorName: 'Test Rep',
  reportDate: '2026-12-03',
  location: 'Office',
  signature: 'Test Rep',
  signedOn: '2026-12-03',
  lockAll: true,
  lockRows: false,
  rows: [{ spentOn: '2026-12-02', item: 'Parking', details: 'Airport parking', amount: '12.50', payer: 'personal', receiptAttached: true }],
});
const lockedSummary = await reimbursementAcroFormSummary(lockedBytes);
assert.equal(lockedSummary.editableItem, false);
assert.equal(lockedSummary.readOnlyContractor, true);
assert.equal(lockedSummary.readOnlySignature, true);
assert.equal(normalizeExpenseDate('12/2/2026'), '2026-12-02');
assert.equal(normalizeExpenseDate('2026-02-31'), null);
const preparedFields = {
  contractor_name: 'Edited Name',
  report_date: '2026-12-03',
  location: 'Office',
  [reimbursementRowField(0, 'date')]: '12/02/2026',
  [reimbursementRowField(0, 'item')]: 'Airport parking',
  [reimbursementRowField(0, 'details')]: 'Airport parking',
  [reimbursementRowField(0, 'amount')]: '$12.50',
  [reimbursementRowField(0, 'receipt')]: true,
};
assert.throws(() => prepareExpenseForm({
  fields: {
    ...preparedFields,
    [reimbursementRowField(0, 'item')]: 'Mileage',
  },
  lineIds: lineIdsForSubmission(null, 15),
  week: friday,
  today: '2026-12-04',
  declaration: 'none',
  intent: 'draft',
  profileName: 'Account Name',
}), /cannot include expense lines/);
assert.throws(() => prepareExpenseForm({
  fields: preparedFields,
  lineIds: lineIdsForSubmission(null, 15),
  week: friday,
  today: '2026-12-04',
  declaration: 'lines',
  intent: 'submit',
  profileName: 'Account Name',
}), /Confirm the signature/);
const prepared = prepareExpenseForm({
  fields: preparedFields,
  lineIds: lineIdsForSubmission(null, 15),
  week: friday,
  today: '2026-12-04',
  declaration: 'lines',
  intent: 'submit',
  profileName: 'Account Name',
  signatureStamp: { name: 'Test Rep', date: '2026-12-04' },
});
assert.equal(prepared.contractorName, 'Account Name');
assert.equal(prepared.reportDate, '2026-12-04');
const drafted = prepareExpenseForm({
  fields: preparedFields,
  lineIds: lineIdsForSubmission(null, 15),
  week: friday,
  today: '2026-12-04',
  declaration: 'lines',
  intent: 'draft',
  profileName: 'Account Name',
});
assert.equal(drafted.reportDate, null);
assert.equal(drafted.signature, null);
const otherItem = prepareExpenseForm({
  fields: {
    ...preparedFields,
    [reimbursementRowField(0, 'item')]: 'Other',
    [reimbursementRowField(0, 'item_other')]: 'Toll',
  },
  lineIds: lineIdsForSubmission(null, 15),
  week: friday,
  today: '2026-12-04',
  declaration: 'lines',
  intent: 'draft',
  profileName: 'Account Name',
});
assert.equal(otherItem.rows[0].item, 'Toll');
assert.equal(prepared.signature, 'Test Rep');
assert.equal(prepared.signedOn, '2026-12-04');
assert.equal(prepared.rows.length, 1);
assert.equal(prepared.rows[0].spentOn, '2026-12-02');
assert.equal(prepared.rows[0].amount, '12.50');
assert.equal(prepared.rows[0].payer, 'personal');
assert.equal('receiptAttached' in prepared.rows[0], false);
const stored = new Map<string, { lineId: string; item: string; amount: string }>();
let sequence = 0;
const api = {
  async saveExpenseDraft() {
    return interpretExpenseSubmission({
      ...submission,
      status: 'draft',
      lines: [...stored.values()].map((line) => ({
        lineId: line.lineId,
        payer: 'personal',
        amount: line.amount,
        details: 'Airport parking',
        spentOn: '2026-12-02',
        item: line.item,
        showId: null,
        showName: null,
        projectName: 'Office',
        receipts: [],
      })),
      events: [],
    });
  },
  async addExpenseLine(input: { item: string; amount: string }) {
    const lineId = `line-${sequence += 1}`;
    stored.set(lineId, { lineId, item: input.item, amount: input.amount });
    return api.saveExpenseDraft();
  },
  async updateExpenseLine(input: { lineId: string; item: string; amount: string }) {
    stored.set(input.lineId, { lineId: input.lineId, item: input.item, amount: input.amount });
    return api.saveExpenseDraft();
  },
  async removeExpenseLine(lineId: string) {
    stored.delete(lineId);
    return api.saveExpenseDraft();
  },
};
const firstSave = await syncExpenseRecords(api, {
  weekStart: friday.weekStart,
  declaration: 'lines',
  prepared: { ...prepared, rows: [{ ...prepared.rows[0], lineId: null }] },
});
assert.equal(firstSave.lines.length, 1);
const retry = await syncExpenseRecords(api, {
  weekStart: friday.weekStart,
  declaration: 'lines',
  prepared: { ...prepared, rows: [{ ...prepared.rows[0], lineId: firstSave.lines[0].lineId, amount: '13.00' }] },
});
assert.equal(stored.size, 1);
assert.equal(retry.lines[0].lineId, firstSave.lines[0].lineId);
assert.equal(retry.lines[0].amount, '13.00');
const renamed = await syncExpenseRecords(api, {
  weekStart: friday.weekStart,
  declaration: 'lines',
  prepared: { ...prepared, rows: [{ ...prepared.rows[0], lineId: firstSave.lines[0].lineId, item: 'Uber' }] },
});
assert.equal(renamed.lines[0].lineId, firstSave.lines[0].lineId);
assert.equal(renamed.lines[0].item, 'Uber');
assert.equal(stored.size, 1);
let removedCompany = false;
const companyApi = {
  async saveExpenseDraft() {
    return interpretExpenseSubmission({
      ...submission,
      status: 'draft',
      lines: submission.lines,
      events: [],
    });
  },
  async addExpenseLine() {
    return companyApi.saveExpenseDraft();
  },
  async updateExpenseLine() {
    return companyApi.saveExpenseDraft();
  },
  async removeExpenseLine(lineId: string) {
    if (lineId === '66666666-6666-4666-8666-666666666666') removedCompany = true;
    return companyApi.saveExpenseDraft();
  },
};
const keptCompany = await syncExpenseRecords(companyApi, {
  weekStart: friday.weekStart,
  declaration: 'lines',
  prepared: { ...prepared, rows: [{ ...prepared.rows[0], lineId: '33333333-3333-4333-8333-333333333333' }] },
});
assert.equal(removedCompany, false);
assert.equal(keptCompany.lines.some((line) => line.payer === 'company'), true);
const viewer = reimbursementViewerHtml();
assert.equal(viewer.includes('AnnotationLayer'), true);
assert.equal(viewer.includes('renderForms: true'), true);
assert.equal(viewer.includes('contractor_name'), true);
assert.equal(viewer.includes('pdfjs-dist@4.10.38'), true);
assert.equal(viewer.includes("type: 'items'"), true);
assert.equal(viewer.includes("element.type = 'date'"), true);
assert.equal(viewer.includes("intent: 'print'"), true);
assert.equal(viewer.includes("element.removeAttribute('maxlength')"), true);
assert.equal(viewer.includes('id="date-popup"'), true);
assert.equal(viewer.includes("timeZone: 'America/Chicago'"), true);
assert.equal(viewer.includes('iso >= weekStart && iso <= weekEnd'), true);
assert.equal(viewer.includes('function usd'), true);
assert.equal(expenseHome.includes('expenseReceiptRowVisible'), true);
assert.equal(viewer.includes("select.value === 'Other'"), true);
assert.equal(viewer.includes('Paid by'), false);
assert.equal(viewer.includes('<img'), false);
assert.equal(viewer.includes('<script type="module">'), true);
const hostedViewer = reimbursementViewerHtml({
  scriptUrl: '/reimbursement-viewer.js',
  pdfJsUrl: '/pdfjs/pdf.min.mjs',
  workerUrl: '/pdfjs/pdf.worker.min.mjs',
});
assert.equal(hostedViewer.includes('<script type="module" src="/reimbursement-viewer.js"></script>'), true);
assert.equal(hostedViewer.includes('<script type="module">'), false);
assert.equal(hostedViewer.includes('cdn.jsdelivr.net'), false);
assert.equal(hostedViewer.includes('id="reimbursement-viewer-config"'), true);
assert.equal(hostedViewer.includes('"/pdfjs/pdf.min.mjs"'), true);
assert.equal(hostedViewer.includes('"/pdfjs/pdf.worker.min.mjs"'), true);
const viewerScript = reimbursementViewerScript();
assert.equal(viewerScript.includes('<script'), false);
assert.equal(viewerScript.includes('function usd'), true);
assert.equal(viewerScript.includes("element.type = 'date'"), true);
assert.equal(viewerScript.includes('id="date-popup"'), false);
assert.equal(viewerScript.includes("timeZone: 'America/Chicago'"), true);
assert.equal(viewerScript.includes('iso >= weekStart && iso <= weekEnd'), true);
assert.equal(viewerScript.includes("select.value === 'Other'"), true);
assert.equal(viewerScript.includes('Follows the stored receipt'), true);
assert.equal(viewerScript.includes('reimbursement-viewer-config'), true);
assert.equal(viewerScript.includes('AnnotationLayer'), true);
assert.equal(viewerScript.includes('renderForms: true'), true);
const frame = fs.readFileSync(new URL('../../../../web/src/components/ExpensePdfFrame.tsx', import.meta.url), 'utf8');
assert.equal(frame.includes('reimbursement-viewer.html'), true);
assert.equal(frame.includes('srcDoc'), false);
const webPackage = fs.readFileSync(new URL('../../../../web/package.json', import.meta.url), 'utf8');
assert.equal(webPackage.includes('404.html'), false);
const redirects = fs.readFileSync(new URL('../../../../web/public/_redirects', import.meta.url), 'utf8');
assert.equal(redirects.includes('/*    /index.html   200'), true);
const headers = fs.readFileSync(new URL('../../../../web/public/_headers', import.meta.url), 'utf8');
assert.equal(headers.includes("script-src 'self'"), true);
assert.equal(headers.includes("script-src 'self' 'unsafe-inline'"), false);
assert.equal(headers.includes('unsafe-inline'), true);
assert.equal(headers.includes("frame-ancestors 'none'"), true);
assert.equal(headers.includes("frame-ancestors 'self'"), true);
assert.equal(headers.includes('X-Frame-Options: DENY'), true);
assert.equal(headers.includes('X-Frame-Options: SAMEORIGIN'), true);
assert.equal(headers.includes('! Content-Security-Policy'), true);
assert.equal(headers.includes('! X-Frame-Options'), true);
const joinedViewer = `
/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
/reimbursement-viewer.html
  Content-Security-Policy: frame-ancestors 'self'
  X-Frame-Options: SAMEORIGIN
`;
const joined = cloudflareResponseHeaders(joinedViewer, '/reimbursement-viewer.html');
assert.equal(joined.get('content-security-policy'), "frame-ancestors 'none', frame-ancestors 'self'");
assert.equal(joined.get('x-frame-options'), 'DENY, SAMEORIGIN');
const detachedTooEarly = `
/reimbursement-viewer
  ! Content-Security-Policy
  ! X-Frame-Options
  Content-Security-Policy: frame-ancestors 'self'
  X-Frame-Options: SAMEORIGIN
/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
`;
const early = cloudflareResponseHeaders(detachedTooEarly, '/reimbursement-viewer');
assert.equal(early.get('content-security-policy'), "frame-ancestors 'self', frame-ancestors 'none'");
assert.equal(early.get('x-frame-options'), 'SAMEORIGIN, DENY');
const viewerPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
for (const viewerPath of ['/reimbursement-viewer.html', '/reimbursement-viewer']) {
  const viewerHeaders = cloudflareResponseHeaders(headers, viewerPath);
  assert.equal(viewerHeaders.get('content-security-policy'), viewerPolicy);
  assert.equal(viewerHeaders.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(viewerHeaders.get('x-content-type-options'), 'nosniff');
  assert.equal(viewerHeaders.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(viewerHeaders.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.equal(viewerHeaders.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.equal(viewerHeaders.get('cache-control'), 'no-cache');
}
const appHeaders = cloudflareResponseHeaders(headers, '/expenses');
assert.equal(appHeaders.get('x-frame-options'), 'DENY');
assert.equal(appHeaders.get('content-security-policy')?.includes("frame-ancestors 'none'"), true);
assert.equal(appHeaders.get('content-security-policy')?.includes("frame-ancestors 'self'"), false);
assert.equal(appHeaders.get('content-security-policy')?.includes("script-src 'self' 'unsafe-inline'"), false);
const scriptHeaders = cloudflareResponseHeaders(headers, '/reimbursement-viewer.js');
assert.equal(scriptHeaders.get('x-frame-options'), 'DENY');
assert.equal(scriptHeaders.get('content-security-policy')?.includes("frame-ancestors 'none'"), true);
assert.equal(scriptHeaders.get('content-security-policy')?.includes("frame-ancestors 'self'"), false);
assert.equal(scriptHeaders.get('content-type'), 'text/javascript; charset=utf-8');
const assetHeaders = cloudflareResponseHeaders(headers, '/assets/index.js');
assert.equal(assetHeaders.get('cache-control'), 'public, max-age=31536000, immutable');
assert.equal(assetHeaders.get('x-frame-options'), 'DENY');
const pagesAssets = ['/index.html', '/reimbursement-viewer.html', '/reimbursement-viewer.js', '/assets/index.js'];
assert.deepEqual(cloudflarePagesRoute('/reimbursement-viewer.html', pagesAssets), { status: 308, location: '/reimbursement-viewer' });
assert.deepEqual(cloudflarePagesRoute('/reimbursement-viewer', pagesAssets), { status: 200, location: null });
assert.deepEqual(cloudflarePagesRoute('/about/index.html', ['/about/index.html']), { status: 308, location: '/about/' });
assert.deepEqual(cloudflarePagesRoute('/expenses', pagesAssets), { status: 200, location: null });
assert.deepEqual(cloudflarePagesRoute('/missing.js', [...pagesAssets, '/404.html']), { status: 404, location: null });
const nativeEditor = fs.readFileSync(new URL('../components/expense-pdf-editor.tsx', import.meta.url), 'utf8');
assert.equal(nativeEditor.includes('source={{ html: channel.html'), true);
const pdfMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261204120000_expense_form_pdf.sql', import.meta.url), 'utf8');
assert.equal(pdfMigration.includes('form_pdf_path'), true);
assert.equal(pdfMigration.includes('save_expense_form_pdf'), true);
assert.equal(pdfMigration.includes('the completed reimbursement form was not stored'), true);
assert.equal(pdfMigration.includes('formStored'), true);
assert.equal(pdfMigration.includes("bucket_id = 'receipts'"), true);
assert.equal(pdfMigration.includes('expense.final_approve'), false);
const personalMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261204150000_expense_form_personal.sql', import.meta.url), 'utf8');
assert.equal(personalMigration.includes('form_contractor_name'), true);
assert.equal(personalMigration.includes('formContractorName'), true);
assert.equal(personalMigration.includes("line.payer = 'personal'"), true);
assert.equal(personalMigration.includes('a week with no expenses cannot include lines'), true);
assert.equal(personalMigration.includes('the completed reimbursement form was not stored'), true);
const orderMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261204170000_expense_filing_order.sql', import.meta.url), 'utf8');
assert.equal(orderMigration.includes('file the earlier reporting week before this one'), true);
assert.equal(orderMigration.includes('a future expense week is not open'), true);
assert.equal(orderMigration.includes("date '2026-12-04'"), true);
assert.equal(orderMigration.includes("new.status = 'draft'"), true);
const paymentMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261204190000_expense_return_and_payment.sql', import.meta.url), 'utf8');
assert.equal(paymentMigration.includes('a paid reimbursement cannot be returned'), true);
assert.equal(paymentMigration.includes('this reimbursement is already paid'), true);
assert.equal(paymentMigration.includes('the payment amount must match the personal reimbursement'), true);
assert.equal(paymentMigration.includes('insert into public.expense_payments'), true);
assert.equal(paymentMigration.includes('final_approve_expense'), false);
assert.equal(paymentMigration.includes("tg_op = 'INSERT' or old.status = 'draft'"), true);
assert.equal(paymentMigration.includes('not added to show category'), true);
assert.equal(paymentMigration.includes('primary key'), true);
assert.equal(
  expenseSubmissionStatusText({ status: 'draft', declaration: 'lines', lines: [], returnReason: 'Need a receipt' }),
  'Returned for correction: Need a receipt This week is not filed.',
);
assert.equal(
  expenseSubmissionStatusText({
    status: 'final_approved',
    declaration: 'lines',
    lines: submission.lines,
    payment: { amount: '12.50', paidOn: '2026-12-04', recordedByCode: 'TEST-FINAL' },
  }),
  'Paid 12.50 on 2026-12-04. Recorded by TEST-FINAL.',
);
assert.equal(interpretPaidReimbursements([{
  submissionId: submission.submissionId,
  employeeCode: 'TEST-REP',
  weekStart: '2026-11-28',
  weekEnd: '2026-12-04',
  amount: '12.50',
  paidOn: '2026-12-04',
  recordedByCode: 'TEST-ADMIN',
}]).length, 1);
const returned = interpretExpenseSubmission({
  ...submission,
  status: 'draft',
  returnReason: 'Need a receipt',
  events: [{ ...submission.events[0], action: 'returned', note: 'Need a receipt' }],
});
assert.equal(returned.events[0].note, 'Need a receipt');
assert.equal(returned.payment, null);
assert.equal(expenseEventLabel('returned'), 'Returned for correction');
const itemMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261204210000_expense_item_and_receipt.sql', import.meta.url), 'utf8');
assert.equal(itemMigration.includes('report_date = null'), true);
assert.equal(itemMigration.includes('report_date = v_today'), true);
assert.equal(itemMigration.includes('remove_expense_receipt'), true);
assert.equal(itemMigration.includes('receipts_owner_delete'), true);
assert.equal(itemMigration.includes('expense_payments'), false);
assert.equal(expenseHome.includes('Preview'), true);
assert.equal(expenseHome.includes('Replace'), true);
assert.equal(expenseHome.includes('Remove'), true);

const {
  RECEIPT_EMPTY,
  RECEIPT_MAX_BYTES,
  RECEIPT_RENAMED,
  RECEIPT_TOO_LARGE,
  RECEIPT_TYPE,
  receiptRejection,
  receiptStorageName,
  receiptUploadResult,
} = await import('../supabase/functions/_shared/receipt-file.ts');
const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
const text = new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]);
assert.equal(receiptRejection('parking.pdf', pdf.length, pdf), null);
assert.equal(receiptRejection('PHOTO.JPG', jpeg.length, jpeg), null);
assert.equal(receiptRejection('photo.jpeg', jpeg.length, jpeg), null);
assert.equal(receiptRejection('receipt.PNG', png.length, png), null);
assert.equal(receiptRejection('empty.pdf', 0, new Uint8Array()), RECEIPT_EMPTY);
assert.equal(receiptRejection('notes.txt', text.length, text), RECEIPT_TYPE);
assert.equal(receiptRejection('scan.heic', jpeg.length, jpeg), RECEIPT_TYPE);
assert.equal(receiptRejection('photo.gif', gif.length, gif), RECEIPT_TYPE);
assert.equal(receiptRejection('photo.jpg', gif.length, gif), RECEIPT_RENAMED);
assert.equal(receiptRejection('notes.pdf', text.length, text), RECEIPT_RENAMED);
assert.equal(receiptRejection('photo.png', pdf.length, pdf), RECEIPT_RENAMED);
const exact = new Uint8Array(RECEIPT_MAX_BYTES);
exact.set(pdf);
assert.equal(receiptRejection('exact.pdf', exact.length, exact), null);
const over = new Uint8Array(RECEIPT_MAX_BYTES + 1);
over.set(pdf);
assert.equal(receiptRejection('big.pdf', over.length, over), RECEIPT_TOO_LARGE);
assert.equal(receiptRejection('big.exe', over.length, over), RECEIPT_TOO_LARGE);
assert.equal(receiptStorageName('expense-reimbursement.pdf'), 'receipt.pdf');
assert.equal(receiptStorageName('week-expense-reimbursement.pdf').endsWith('-expense-reimbursement.pdf'), false);
assert.throws(() => receiptUploadResult(400, { error: RECEIPT_RENAMED }), new RegExp(RECEIPT_RENAMED.replace(/[.]/g, '\\.')));
assert.equal(receiptUploadResult(200, { path: 'person/file.pdf' }), 'person/file.pdf');
const receiptLimits = fs.readFileSync(new URL('../../../../supabase/migrations/20261207180000_receipt_file_limits.sql', import.meta.url), 'utf8');
assert.equal(receiptLimits.includes('file_size_limit = 10485760'), true);
assert.equal(receiptLimits.includes("'image/jpeg'"), true);
assert.equal(receiptLimits.includes("'image/png'"), true);
assert.equal(receiptLimits.includes("'application/pdf'"), true);
assert.equal(receiptLimits.includes('%-expense-reimbursement.pdf'), true);
assert.equal(receiptLimits.includes('10485760'), true);
assert.equal(receiptFiles.includes('receiptRejection'), true);
assert.equal(receiptFiles.includes("mimeTypes: ['application/pdf', 'image/jpeg', 'image/png']"), true);
assert.equal(receiptFiles.includes("mimeTypes: ['image/*', 'application/pdf']"), false);
assert.equal(receiptFiles.includes('functions/v1/receipt-upload'), true);
const webFiles = fs.readFileSync(new URL('../../../../web/src/lib/files.ts', import.meta.url), 'utf8');
assert.equal(webFiles.includes('receiptRejection'), true);
assert.equal(webFiles.includes('functions/v1/receipt-upload'), true);
assert.equal(page.includes('uploadReceipt'), true);
assert.equal(page.includes('accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"'), true);
const receiptFunction = fs.readFileSync(new URL('../supabase/functions/receipt-upload/index.ts', import.meta.url), 'utf8');
assert.equal(receiptFunction.includes('receiptRejection'), true);
assert.equal(receiptFunction.includes('RECEIPT_CONTENT_TYPE'), true);
assert.equal(receiptFunction.includes('x-upsert'), true);
assert.equal(EXPENSE_RULES.includes('10 MB'), true);
assert.equal(EXPENSE_RULES.includes('Renaming a file does not change its type.'), true);

console.log('expense tests passed');
