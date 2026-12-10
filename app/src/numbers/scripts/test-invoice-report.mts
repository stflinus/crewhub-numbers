import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  INVOICE_PAYABLE_CLAIMS_ENABLED,
  assertApprovedPaymentAllowed,
  buildAllInvoices,
  buildDeedFeeInvoices,
  buildDirectorInvoices,
  buildSalesRepInvoices,
  canGenerateApprovedPayment,
  claimInvoiceEarnings,
  claimableEarningKeys,
  directorDealEarningKey,
  filterInvoiceHistory,
  issueInvoice,
  invoiceIssuePayload,
  payableLineAmountSum,
  provisionalDirectorOverrideCents,
  provisionalDirectorRateBps,
  resolveDirectorDeals,
  salesEarningKey,
} from '../lib/invoice-report.ts';
import {
  csvEscape,
  invoiceDetailCsv,
  invoiceHistoryCsv,
  invoiceListCsv,
  invoicePrintHtml,
} from '../lib/invoice-export.ts';
import type { ManifestPotential } from '../lib/parse-manifest-potential.ts';
import type { OfficeFinanceRow } from '../lib/deal-office-finance.ts';
import { PROVISIONAL_SERENITY_DEED_CENTS } from '../lib/financial-report.ts';

function quote(overrides: Partial<ManifestPotential> & Pick<ManifestPotential, 'manifestId' | 'bookingId' | 'participantNames'>): ManifestPotential {
  return {
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    showName: 'Fairfax, Virginia — November 2026',
    showCode: 'YES',
    salePrice: '6400.00',
    salesmanText: overrides.participantNames.join(' / '),
    shareCents: overrides.shareCents ?? [89600],
    linkedEmployeeIds: [],
    paidOffCount: 1,
    mortgagedCount: 0,
    creditCardPreauthorization: false,
    checkOvernightedBeforeFriday: false,
    rescissionCleared: true,
    availability: 'available',
    unavailableReason: null,
    explanation: 'PAC $1,200 · 16% after PAC',
    pacCents: 120000,
    netCents: 520000,
    rateBasisPoints: 1600,
    commissionCents: 89600,
    weekStart: '2026-11-15',
    weekEnd: '2026-11-21',
    approvalEligibility: 'eligible',
    approved: false,
    ...overrides,
  };
}

const adaBo = quote({
  manifestId: 'm-1',
  bookingId: 'A-1',
  participantNames: ['Ada', 'Bo'],
  shareCents: [44800, 44800],
  commissionCents: 89600,
});

const adaOnly = quote({
  manifestId: 'm-2',
  bookingId: 'A-2',
  participantNames: ['Ada'],
  shareCents: [50000],
  commissionCents: 50000,
  paidOffCount: 0,
  mortgagedCount: 2,
  pacCents: 280000,
  salePrice: '8000.00',
});

const blankBooking = quote({
  manifestId: 'm-blank',
  bookingId: '',
  participantNames: ['Ada'],
  shareCents: [10000],
  commissionCents: 10000,
  paidOffCount: 1,
  mortgagedCount: 0,
});

const unavailable = quote({
  manifestId: 'm-3',
  bookingId: 'A-3',
  participantNames: ['Cara'],
  availability: 'unavailable',
  unavailableReason: 'Missing deed inputs',
  approvalEligibility: 'not_eligible',
  commissionCents: null,
  shareCents: null,
  pacCents: null,
  paidOffCount: 0,
  mortgagedCount: 0,
});

const finance: OfficeFinanceRow[] = [
  {
    dealId: '55555555-5555-4555-8555-555555555551',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: 'A-1',
    amountCollectedCents: 640000,
    paymentMethod: 'Credit card',
    paidOffCount: 1,
    mortgagedCount: 0,
    pacCents: 120000,
  },
  {
    dealId: '55555555-5555-4555-8555-555555555552',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: 'A-2',
    amountCollectedCents: 800000,
    paymentMethod: 'Check in hand',
    paidOffCount: 0,
    mortgagedCount: 2,
    pacCents: 280000,
  },
  {
    dealId: '55555555-5555-4555-8555-555555555561',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: '',
    amountCollectedCents: 11100,
    paymentMethod: 'Credit card',
    paidOffCount: 1,
    mortgagedCount: 0,
    pacCents: 120000,
  },
  {
    dealId: '55555555-5555-4555-8555-555555555562',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: '',
    amountCollectedCents: 22200,
    paymentMethod: 'Credit card',
    paidOffCount: 0,
    mortgagedCount: 1,
    pacCents: 140000,
  },
];

assert.equal(provisionalDirectorRateBps(3500000), 300);
assert.equal(provisionalDirectorRateBps(3600000), 350);
assert.equal(provisionalDirectorOverrideCents(4000000), Math.round((4000000 * 350) / 10000));

const sales = buildSalesRepInvoices({
  potentials: [adaBo, adaOnly, unavailable],
  reimbursements: [{
    submissionId: 'sub-paid',
    payee: 'Ada',
    amountCents: 25000,
    weekStart: '2026-11-15',
    weekEnd: '2026-11-21',
    detail: 'Already paid hotel',
    alreadyPaid: true,
  }],
});
assert.equal(sales.length, 3);
const ada = sales.find((invoice) => invoice.payee === 'Ada');
assert.ok(ada);
assert.equal(ada!.rateStatus, 'confirmed');
assert.equal(ada!.paymentGate, 'eligible_for_approval');
assert.equal(canGenerateApprovedPayment(ada!), true);
assert.equal(ada!.lines.some((line) => line.kind === 'reimbursement' && line.alreadyPaid), true);
assert.equal(ada!.lines.some((line) => line.kind === 'reimbursement' && line.payable), false);
assert.equal(ada!.payableSubtotalCents, 44800 + 50000);
assert.notEqual(ada!.payableSubtotalCents, ada!.subtotalCents);
assert.equal(payableLineAmountSum(ada!.lines), 44800 + 50000);
assert.equal(INVOICE_PAYABLE_CLAIMS_ENABLED, false);
assert.deepEqual(claimableEarningKeys(ada!), []);
assert.ok(ada!.lines.some((line) => line.payable && line.earningKey === salesEarningKey('m-1', 0)));

const cara = sales.find((invoice) => invoice.payee === 'Cara');
assert.ok(cara);
assert.equal(cara!.lines[0]?.amountCents, null);
assert.equal(canGenerateApprovedPayment(cara!), false);
assert.deepEqual(claimableEarningKeys(cara!), []);

const directors = buildDirectorInvoices({
  potentials: [adaBo, adaOnly],
  finance,
  directors: [
    { dealId: finance[0]!.dealId, spreadsheetId: 'sheet-a', sheetId: 1, bookingId: 'A-1', directorName: 'Dana' },
    { dealId: finance[1]!.dealId, spreadsheetId: 'sheet-a', sheetId: 1, bookingId: 'A-2', directorName: 'Dana' },
  ],
});
assert.equal(directors.length, 1);
assert.equal(directors[0]?.rateStatus, 'provisional');
assert.equal(directors[0]?.paymentGate, 'blocked_provisional');
assert.equal(canGenerateApprovedPayment(directors[0]!), false);
assert.deepEqual(claimableEarningKeys(directors[0]!), []);
assert.equal(directors[0]?.lines.some((line) => line.earningKey === directorDealEarningKey(finance[0]!.dealId)), true);
assert.equal(directors[0]?.lines[directors[0]!.lines.length - 1]?.amountCents, provisionalDirectorOverrideCents(640000 + 800000));

// Blank booking finance rows stay distinct by deal UUID for director + deed attribution.
const blankDirectors = buildDirectorInvoices({
  potentials: [blankBooking],
  finance,
  directorDeals: [
    { dealId: finance[2]!.dealId, directorName: 'Dana', amountCollectedCents: 11100 },
    { dealId: finance[3]!.dealId, directorName: 'Dana', amountCollectedCents: 22200 },
  ],
});
assert.equal(blankDirectors[0]?.lines.some((line) => line.earningKey === directorDealEarningKey(finance[2]!.dealId)), true);
assert.equal(blankDirectors[0]?.lines.some((line) => line.earningKey === directorDealEarningKey(finance[3]!.dealId)), true);

// Ambiguous blank booking IDs must not guess directors via booking join alone.
const noGuessedBlankDirectors = resolveDirectorDeals({
  potentials: [blankBooking],
  finance,
  directors: [
    { spreadsheetId: 'sheet-a', sheetId: 1, bookingId: '', directorName: 'Guessed' },
    { spreadsheetId: 'sheet-a', sheetId: 1, bookingId: 'A-1', directorName: 'Dana' },
  ],
});
assert.equal(noGuessedBlankDirectors.some((row) => row.bookingId === ''), false);
assert.equal(noGuessedBlankDirectors.some((row) => row.dealId === finance[0]!.dealId), true);

const deeds = buildDeedFeeInvoices({ potentials: [adaBo, adaOnly, blankBooking], finance });
assert.equal(deeds.length, 1);
assert.equal(deeds[0]?.kind, 'company_deed');
assert.equal(deeds[0]?.rateStatus, 'provisional');
assert.deepEqual(claimableEarningKeys(deeds[0]!), []);
assert.equal(deeds[0]?.lines.some((line) => line.earningKey === `deed:${finance[0]!.dealId}`), true);
assert.equal(deeds[0]?.lines.some((line) => line.earningKey === `deed:${finance[2]!.dealId}`), true);
assert.equal(deeds[0]?.lines.some((line) => line.earningKey === `deed:${finance[3]!.dealId}`), true);
assert.equal(deeds[0]?.lines.some((line) => line.earningKey === `deed:${blankBooking.manifestId}`), false);
assert.equal(deeds[0]?.lines.every((line) => line.deductionCents === 0), true);

// Blank-booking Potential alone must not invent a deed charge without a finance deal UUID.
const blankPotentialOnlyDeeds = buildDeedFeeInvoices({
  potentials: [blankBooking],
  finance: [],
});
assert.equal(blankPotentialOnlyDeeds.length, 0);

const all = buildAllInvoices({
  potentials: [adaBo, adaOnly],
  finance,
  directors: [{ dealId: finance[0]!.dealId, spreadsheetId: 'sheet-a', sheetId: 1, bookingId: 'A-1', directorName: 'Dana' }],
});
assert.ok(all.some((invoice) => invoice.kind === 'sales_rep'));
assert.ok(all.some((invoice) => invoice.kind === 'director'));
assert.ok(all.some((invoice) => invoice.kind === 'company_deed'));

// Preview archival only: eligible invoices archive without payable claims.
const firstIssue = issueInvoice([], ada!);
assert.equal(firstIssue.ok, true);
if (!firstIssue.ok) throw new Error('expected issue');
assert.equal(firstIssue.record.claimsPayable, false);
assert.deepEqual(firstIssue.record.claimedKeys, []);
const secondIssue = issueInvoice(firstIssue.history, ada!);
assert.equal(secondIssue.ok, true);
if (!secondIssue.ok) throw new Error('expected second preview archive');
assert.equal(secondIssue.record.claimsPayable, false);
const claim = claimInvoiceEarnings(new Set([salesEarningKey('m-1', 0)]), ada!);
assert.equal(claim.ok, true);
assert.deepEqual(claim.keys, []);

const provisionalIssue = issueInvoice([], directors[0]!);
assert.equal(provisionalIssue.ok, true);
if (!provisionalIssue.ok) throw new Error('expected provisional archive');
assert.equal(provisionalIssue.record.claimsPayable, false);
assert.deepEqual(provisionalIssue.record.claimedKeys, []);

const ineligibleIssue = issueInvoice([], cara!);
assert.equal(ineligibleIssue.ok, true);
if (!ineligibleIssue.ok) throw new Error('expected ineligible archive');
assert.equal(ineligibleIssue.record.claimsPayable, false);
assert.deepEqual(ineligibleIssue.record.claimedKeys, []);

const filtered = filterInvoiceHistory(firstIssue.history, { kind: 'sales_rep', payee: 'Ada' });
assert.equal(filtered.length, 1);

const payload = invoiceIssuePayload(ada!);
assert.equal(payload.paymentGate, 'eligible_for_approval');
assert.equal(Array.isArray(payload.lines), true);

assert.equal(csvEscape('=1+1'), `"'=1+1"`);
assert.equal(invoiceListCsv(all).includes('Payable subtotal') || invoiceListCsv(all).includes('payable'), true);
assert.equal(invoiceListCsv(all).includes('blocked_provisional'), true);
assert.equal(invoiceDetailCsv(ada!).includes('Already paid'), true);
assert.equal(invoiceHistoryCsv(firstIssue.history).includes(firstIssue.record.invoiceId), true);
assert.equal(invoicePrintHtml(directors[0]!).includes('cannot generate approved payments'), true);
assert.equal(invoicePrintHtml(directors[0]!).includes('do not claim payable earnings'), true);
assert.equal(invoicePrintHtml(ada!).includes('Payable subtotal'), true);
assert.equal(invoicePrintHtml(ada!).includes('existing CrewHub admin first-approval then final-approver'), true);
assert.equal(invoicePrintHtml(ada!).includes('Payable invoice claims stay off'), true);
assert.equal(invoicePrintHtml(ada!).includes('PREVIEW ONLY'), true);

const webApp = fs.readFileSync(new URL('../../../../web/src/App.tsx', import.meta.url), 'utf8');
assert.equal(webApp.includes('path="invoices"'), true);
assert.equal(webApp.includes("roles={['admin']}"), true);

const webInvoices = fs.readFileSync(new URL('../../../../web/src/pages/Invoices.tsx', import.meta.url), 'utf8');
assert.equal(webInvoices.includes('issueCommissionInvoice'), true);
assert.equal(webInvoices.includes('loadCommissionInvoiceHistory'), true);
assert.equal(webInvoices.includes('alreadyPaid: true'), true);
assert.equal(webInvoices.includes('openInvoicePrintWindow'), true);
assert.equal(webInvoices.includes('assertApprovedPaymentAllowed'), true);
assert.equal(webInvoices.includes('first/final approval'), true);
assert.equal(webInvoices.includes('byShow'), false);
assert.equal(webInvoices.includes("row.bookingId === ''"), true);
assert.equal(webInvoices.includes('Archive preview only'), true);
assert.equal(webInvoices.includes('PREVIEW ONLY'), true);
assert.equal(webInvoices.includes('Issue + claim payables'), false);

const migration = fs.readFileSync(new URL('../../../../supabase/migrations/20261210210000_commission_invoices.sql', import.meta.url), 'utf8');
assert.equal(migration.includes('create table public.commission_invoices'), true);
assert.equal(migration.includes('create table public.commission_invoice_claims'), true);
assert.equal(migration.includes('earning_key text primary key'), true);
assert.equal(migration.includes('issue_commission_invoice'), true);
assert.equal(migration.includes('invoice_earning_claim_ready'), true);
assert.equal(migration.includes('v_claims_payable := false'), true);
assert.equal(migration.includes('preview_only'), true);
assert.equal(migration.includes('expense_payments'), true);
assert.equal(migration.includes('insert into public.commission_invoice_claims'), false);

const source = fs.readFileSync(new URL('../lib/invoice-report.ts', import.meta.url), 'utf8');
assert.equal(source.includes('claimableEarningKeys'), true);
assert.equal(source.includes('INVOICE_PAYABLE_CLAIMS_ENABLED'), true);
assert.equal(source.includes('payableSubtotalCents'), true);
assert.equal(source.includes('alreadyPaid'), true);
assert.equal(source.includes('directorDealEarningKey'), true);
assert.equal(source.includes("if (quote.bookingId === '') continue"), true);

console.log('invoice report tests passed');
