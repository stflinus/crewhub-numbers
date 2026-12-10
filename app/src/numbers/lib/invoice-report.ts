/**
 * Commission / deed invoice builders for CrewHub.
 *
 * Sales-rep amounts reuse confirmed CrewHub Potential commission (PAC, tiers, bonuses,
 * splits, eligibility). Director override tiers and the $500 company deed fee stay
 * provisional Velocity-reference rates and must not generate approved payments.
 *
 * Payable earning claims must integrate with first/final approval and expense_payments
 * before they may insert into commission_invoice_claims. Until that integration is
 * verified, issuance is preview archival only (INVOICE_PAYABLE_CLAIMS_ENABLED=false).
 * Already-paid reimbursements never enter payable totals.
 */

/** Off until DB claim readiness is verified against first/final approval + expense payments. */
export const INVOICE_PAYABLE_CLAIMS_ENABLED = false;

import { dateRangeIsActive, dayInDateRange, periodOverlapsDateRange, type DateRangeFilter } from './date-range.ts';
import { PROVISIONAL_SERENITY_DEED_CENTS } from './financial-report.ts';
import type { OfficeFinanceRow } from './deal-office-finance.ts';
import type { ManifestPotential } from './parse-manifest-potential.ts';
import type { SalesProject } from './parse-projects.ts';
import { moneyCents as parseMoneyCents } from './parse-profit-loss.ts';

export const INVOICE_UNAVAILABLE = 'Unavailable';

export const INVOICE_RULE_CONFLICTS = [
  {
    id: 'director-override-provisional',
    summary:
      'Director override tiers remain unconfirmed in CrewHub business rules. Invoice amounts using Velocity gross-collected tiers are provisional and cannot generate approved payments.',
  },
  {
    id: 'deed-fee-vs-pac',
    summary:
      'Company deed fee invoices use a provisional $500/deed rate. CrewHub already deducts PAC inside sales commission. Deed-fee invoices must not apply PAC again, and sales invoices must not charge the $500 fee.',
  },
  {
    id: 'velocity-director-self-bonus',
    summary:
      'Velocity adds +2% when a rep also directs a tour. CrewHub confirmed sales rates do not include that bonus; sales invoices keep CrewHub Potential only.',
  },
] as const;

/** Provisional director tiers (Velocity reference) — display only. */
export const PROVISIONAL_DIRECTOR_TIERS = [
  { minCents: 0, maxCents: 3600000, rateBps: 300 },
  { minCents: 3600000, maxCents: 4500000, rateBps: 350 },
  { minCents: 4500000, maxCents: 6000000, rateBps: 400 },
  { minCents: 6000000, maxCents: Number.POSITIVE_INFINITY, rateBps: 450 },
] as const;

export type InvoiceKind = 'sales_rep' | 'director' | 'company_deed' | 'project_deed';
export type InvoiceRateStatus = 'confirmed' | 'provisional';
export type InvoicePaymentGate =
  | 'blocked_provisional'
  | 'eligible_for_approval'
  | 'not_eligible'
  | 'preview_only';

export type InvoiceLineKind =
  | 'sales_commission'
  | 'director_override'
  | 'deed_fee'
  | 'reimbursement'
  | 'note';

export type InvoiceLine = {
  earningKey: string;
  kind: InvoiceLineKind;
  label: string;
  detail: string;
  basisCents: number | null;
  deductionCents: number | null;
  amountCents: number | null;
  rateStatus: InvoiceRateStatus;
  /** True when this line may later feed an approved payment path. */
  payable: boolean;
  /** Already settled outside this invoice (e.g. recorded expense payment). */
  alreadyPaid?: boolean;
};

export type CommissionInvoice = {
  invoiceKey: string;
  kind: InvoiceKind;
  title: string;
  payee: string;
  scopeLabel: string;
  weekStart: string | null;
  weekEnd: string | null;
  generatedAt: string;
  rateStatus: InvoiceRateStatus;
  paymentGate: InvoicePaymentGate;
  lines: InvoiceLine[];
  /** All line amounts including informational already-paid rows. */
  subtotalCents: number | null;
  /** Payable-only total; excludes already-paid reimbursements and non-payable lines. */
  payableSubtotalCents: number | null;
  conflicts: readonly { id: string; summary: string }[];
  notes: string[];
};

export type IssuedInvoiceRecord = {
  invoiceId: string;
  issuedAt: string;
  invoice: CommissionInvoice;
  claimedKeys: string[];
  claimsPayable: boolean;
};

export type InvoiceHistoryFilter = {
  kind?: InvoiceKind | 'all';
  payee?: string;
  query?: string;
  rateStatus?: InvoiceRateStatus | 'all';
  paymentGate?: InvoicePaymentGate | 'all';
  weekStart?: string | null;
  weekEnd?: string | null;
  dateRange?: DateRangeFilter;
};

export type InvoiceReimbursementInput = {
  submissionId: string;
  payee: string;
  amountCents: number;
  weekStart: string;
  weekEnd: string;
  detail: string;
  /** When true, excluded from payable totals and not claimable. */
  alreadyPaid: boolean;
};

/** Director attribution prefers stable dealId; booking fields support join only. */
export type InvoiceDirectorDeal = {
  dealId: string;
  directorName: string;
  amountCollectedCents: number;
  spreadsheetId?: string;
  sheetId?: number;
  bookingId?: string;
};

/** @deprecated Prefer InvoiceDirectorDeal with dealId. */
export type InvoiceDirectorBooking = {
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  directorName: string;
  dealId?: string;
};

export type BuildInvoicesInput = {
  potentials: readonly ManifestPotential[];
  finance?: readonly OfficeFinanceRow[];
  /** Preferred: deal-identity director attribution. */
  directorDeals?: readonly InvoiceDirectorDeal[];
  /** Legacy booking join used only to attach dealId from finance when dealId missing. */
  directors?: readonly InvoiceDirectorBooking[];
  reimbursements?: readonly InvoiceReimbursementInput[];
  projects?: readonly SalesProject[];
  showName?: string | null;
  projectId?: string | null;
  weekStart?: string | null;
  /** Inclusive civil range on Potential weekStart/weekEnd. */
  dateRange?: DateRangeFilter | null;
  generatedAt?: string;
  /** Earning keys already claimed in persistent history — excluded from new payable lines. */
  claimedEarningKeys?: ReadonlySet<string>;
};

function bookingKey(spreadsheetId: string, sheetId: number, bookingId: string): string {
  return `${spreadsheetId}:${sheetId}:${bookingId}`;
}

export function salesEarningKey(manifestId: string, participantIndex: number): string {
  return `sales:${manifestId}:${participantIndex}`;
}

export function directorEarningKey(directorName: string, scopeId: string): string {
  return `director:${scopeId}:${directorName.trim().toLowerCase()}`;
}

export function directorDealEarningKey(dealId: string): string {
  return `director-deal:${dealId}`;
}

/** Stable deed identity prefers deal UUID; manifest id is fallback only when deal unknown. */
export function deedEarningKey(dealIdOrManifestId: string): string {
  return `deed:${dealIdOrManifestId}`;
}

export function reimbursementEarningKey(submissionId: string): string {
  return `reimb:${submissionId}`;
}

export function provisionalDirectorRateBps(grossCollectedCents: number): number {
  for (const tier of PROVISIONAL_DIRECTOR_TIERS) {
    if (grossCollectedCents >= tier.minCents && grossCollectedCents < tier.maxCents) {
      return tier.rateBps;
    }
  }
  return PROVISIONAL_DIRECTOR_TIERS[PROVISIONAL_DIRECTOR_TIERS.length - 1]!.rateBps;
}

export function provisionalDirectorOverrideCents(grossCollectedCents: number): number {
  if (!Number.isInteger(grossCollectedCents) || grossCollectedCents < 0) return 0;
  const bps = provisionalDirectorRateBps(grossCollectedCents);
  return Math.round((grossCollectedCents * bps) / 10000);
}

export function canGenerateApprovedPayment(invoice: CommissionInvoice): boolean {
  if (invoice.rateStatus !== 'confirmed') return false;
  if (invoice.paymentGate === 'blocked_provisional') return false;
  if (invoice.paymentGate !== 'eligible_for_approval') return false;
  if (invoice.lines.some((line) => line.rateStatus === 'provisional' && line.payable)) return false;
  return (invoice.payableSubtotalCents ?? 0) > 0;
}

export function lineAmountSum(lines: readonly InvoiceLine[]): number | null {
  let sum = 0;
  let any = false;
  for (const line of lines) {
    if (line.amountCents === null) continue;
    sum += line.amountCents;
    any = true;
  }
  return any ? sum : null;
}

export function payableLineAmountSum(lines: readonly InvoiceLine[]): number | null {
  let sum = 0;
  let any = false;
  for (const line of lines) {
    if (!line.payable || line.alreadyPaid || line.amountCents === null) continue;
    sum += line.amountCents;
    any = true;
  }
  return any ? sum : null;
}

/**
 * Keys that may be inserted into commission_invoice_claims.
 * Disabled while INVOICE_PAYABLE_CLAIMS_ENABLED is false (preview archival only).
 * Provisional / ineligible invoices never claim even when the flag is on.
 */
export function claimableEarningKeys(invoice: CommissionInvoice): string[] {
  if (!INVOICE_PAYABLE_CLAIMS_ENABLED) return [];
  if (!canGenerateApprovedPayment(invoice)) return [];
  return invoice.lines
    .filter((line) => line.payable && !line.alreadyPaid && line.amountCents !== null)
    .map((line) => line.earningKey);
}

function matchesShow(quote: ManifestPotential, showName: string | null | undefined): boolean {
  if (!showName) return true;
  return quote.showName === showName;
}

function matchesWeek(quote: ManifestPotential, weekStart: string | null | undefined): boolean {
  if (!weekStart) return true;
  return quote.weekStart === weekStart;
}

function matchesDateRange(quote: ManifestPotential, range: DateRangeFilter | null | undefined): boolean {
  if (!range || !dateRangeIsActive(range)) return true;
  return periodOverlapsDateRange(quote.weekStart, quote.weekEnd ?? quote.weekStart, range);
}

function projectShowNames(project: SalesProject): Set<string> {
  return new Set(project.shows.map((show) => show.name));
}

function scopedPotentials(input: BuildInvoicesInput): ManifestPotential[] {
  const project = input.projectId
    ? input.projects?.find((item) => item.id === input.projectId) ?? null
    : null;
  const names = project ? projectShowNames(project) : null;
  return input.potentials.filter((quote) => {
    if (!matchesShow(quote, input.showName)) return false;
    if (!matchesWeek(quote, input.weekStart)) return false;
    if (!matchesDateRange(quote, input.dateRange)) return false;
    if (names && !names.has(quote.showName)) return false;
    return true;
  });
}

function scopedFinance(
  finance: readonly OfficeFinanceRow[],
  potentials: readonly ManifestPotential[],
): OfficeFinanceRow[] {
  if (potentials.length === 0) return [...finance];
  const keys = new Set(
    potentials.map((quote) => bookingKey(quote.spreadsheetId, quote.sheetId, quote.bookingId)),
  );
  const sheetKeys = new Set(potentials.map((quote) => `${quote.spreadsheetId}:${quote.sheetId}`));
  return finance.filter((row) => {
    const key = bookingKey(row.spreadsheetId, row.sheetId, row.bookingId);
    if (keys.has(key)) return true;
    // Blank booking IDs: keep finance rows on the same sheet when any scoped potential is blank there.
    if (row.bookingId === '' && sheetKeys.has(`${row.spreadsheetId}:${row.sheetId}`)) {
      return potentials.some(
        (quote) =>
          quote.spreadsheetId === row.spreadsheetId
          && quote.sheetId === row.sheetId
          && quote.bookingId === '',
      );
    }
    return false;
  });
}

/** Resolve director per dealId using explicit directorDeals or booking join + finance. */
export function resolveDirectorDeals(input: BuildInvoicesInput): InvoiceDirectorDeal[] {
  if (input.directorDeals && input.directorDeals.length > 0) {
    return input.directorDeals.filter((row) => row.dealId && row.directorName.trim() !== '');
  }
  const finance = input.finance ?? [];
  const directors = input.directors ?? [];
  const byBooking = new Map<string, string>();
  const byDealId = new Map<string, string>();
  for (const row of directors) {
    const name = row.directorName.trim();
    if (name === '') continue;
    if (row.dealId) byDealId.set(row.dealId, name);
    // Only index non-blank booking IDs — blank IDs are not unique on a sheet.
    if (row.bookingId !== '') {
      byBooking.set(bookingKey(row.spreadsheetId, row.sheetId, row.bookingId), name);
    }
  }
  const out: InvoiceDirectorDeal[] = [];
  const seen = new Set<string>();
  for (const row of finance) {
    if (row.amountCollectedCents === null) continue;
    if (seen.has(row.dealId)) continue;
    const name =
      byDealId.get(row.dealId)
      ?? (row.bookingId !== ''
        ? byBooking.get(bookingKey(row.spreadsheetId, row.sheetId, row.bookingId))
        : undefined);
    if (!name) continue;
    seen.add(row.dealId);
    out.push({
      dealId: row.dealId,
      directorName: name,
      amountCollectedCents: row.amountCollectedCents,
      spreadsheetId: row.spreadsheetId,
      sheetId: row.sheetId,
      bookingId: row.bookingId,
    });
  }
  return out;
}

function paymentGateForSales(quotes: readonly ManifestPotential[]): InvoicePaymentGate {
  const available = quotes.filter((quote) => quote.availability === 'available' && quote.commissionCents !== null);
  if (available.length === 0) return 'preview_only';
  if (available.some((quote) => quote.approvalEligibility === 'eligible')) return 'eligible_for_approval';
  return 'not_eligible';
}

function scopeLabel(input: BuildInvoicesInput): string {
  const project = input.projectId
    ? input.projects?.find((item) => item.id === input.projectId)
    : null;
  if (project) return `Project · ${project.name}`;
  if (input.showName) return `Seminar · ${input.showName}`;
  if (input.weekStart) return `Week of ${input.weekStart}`;
  return 'All loaded Potential';
}

function financeDealIdForPotential(
  quote: ManifestPotential,
  finance: readonly OfficeFinanceRow[],
): string | null {
  const matches = finance.filter(
    (row) =>
      row.spreadsheetId === quote.spreadsheetId
      && row.sheetId === quote.sheetId
      && row.bookingId === quote.bookingId,
  );
  if (matches.length === 1) return matches[0]!.dealId;
  if (quote.bookingId !== '' && matches.length > 1) {
    // Same booking should not map to multiple deals; prefer first stable UUID order.
    return [...matches].map((row) => row.dealId).sort()[0] ?? null;
  }
  return null;
}

/**
 * Build sales-rep commission invoices from CrewHub Potential shares.
 * PAC is already inside commissionCents — never add the provisional deed fee here.
 * Already-paid reimbursements are informational only and excluded from payable totals.
 */
export function buildSalesRepInvoices(input: BuildInvoicesInput): CommissionInvoice[] {
  const quotes = scopedPotentials(input);
  const claimed = input.claimedEarningKeys ?? new Set<string>();
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const scope = scopeLabel(input);
  const byPayee = new Map<string, ManifestPotential[]>();

  for (const quote of quotes) {
    if (quote.participantNames.length === 0) continue;
    quote.participantNames.forEach((name) => {
      const payee = name.trim();
      if (payee === '') return;
      const list = byPayee.get(payee) ?? [];
      list.push(quote);
      byPayee.set(payee, list);
    });
  }

  const invoices: CommissionInvoice[] = [];
  for (const [payee, payeeQuotes] of [...byPayee.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const lines: InvoiceLine[] = [];
    const seen = new Set<string>();
    for (const quote of payeeQuotes) {
      const index = quote.participantNames.findIndex((name) => name.trim() === payee);
      if (index < 0) continue;
      const key = salesEarningKey(quote.manifestId, index);
      if (seen.has(key)) continue;
      seen.add(key);
      const share =
        quote.shareCents && quote.shareCents[index] !== undefined
          ? quote.shareCents[index]!
          : quote.commissionCents;
      const pacShare =
        quote.pacCents === null || quote.participantNames.length === 0
          ? null
          : Math.floor(quote.pacCents / quote.participantNames.length);
      const eligible =
        quote.availability === 'available'
        && quote.approvalEligibility === 'eligible'
        && share !== null
        && !claimed.has(key);
      lines.push({
        earningKey: key,
        kind: 'sales_commission',
        label: `${quote.showName} · ${quote.bookingId || '(blank booking)'}`,
        detail: claimed.has(key)
          ? `${quote.explanation} · already claimed on a prior payable invoice`
          : quote.explanation,
        basisCents: parseMoneyCents(quote.salePrice),
        deductionCents: pacShare,
        amountCents: quote.availability === 'available' ? share : null,
        rateStatus: 'confirmed',
        payable: eligible,
        alreadyPaid: claimed.has(key),
      });
    }

    const reimbLines = (input.reimbursements ?? [])
      .filter((row) => row.payee.trim() === payee)
      .filter((row) => !input.weekStart || row.weekStart === input.weekStart)
      .filter((row) => !input.dateRange || !dateRangeIsActive(input.dateRange)
        || periodOverlapsDateRange(row.weekStart, row.weekEnd, input.dateRange))
      .map((row) => {
        const key = reimbursementEarningKey(row.submissionId);
        const alreadyPaid = row.alreadyPaid || claimed.has(key);
        return {
          earningKey: key,
          kind: 'reimbursement' as const,
          label: alreadyPaid ? 'Reimbursement (already paid)' : 'Reimbursement (unpaid)',
          detail: row.detail,
          basisCents: row.amountCents,
          deductionCents: 0,
          amountCents: row.amountCents,
          rateStatus: 'confirmed' as const,
          // Already-paid reimbursements never enter payable totals or claims.
          payable: !alreadyPaid,
          alreadyPaid,
        };
      });

    const allLines = [...lines, ...reimbLines];
    if (allLines.length === 0) continue;
    const gate = paymentGateForSales(payeeQuotes);
    invoices.push({
      invoiceKey: `sales_rep:${payee}:${input.projectId ?? input.showName ?? input.weekStart ?? 'all'}`,
      kind: 'sales_rep',
      title: 'Sales rep commission invoice',
      payee,
      scopeLabel: scope,
      weekStart: input.weekStart ?? payeeQuotes.find((q) => q.weekStart)?.weekStart ?? null,
      weekEnd: payeeQuotes.find((q) => q.weekEnd)?.weekEnd ?? null,
      generatedAt,
      rateStatus: 'confirmed',
      paymentGate: gate,
      lines: allLines,
      subtotalCents: lineAmountSum(allLines),
      payableSubtotalCents: payableLineAmountSum(allLines),
      conflicts: [],
      notes: [
        'Amounts reuse CrewHub Potential commission (PAC already deducted). Eligible for approval is not approved pay.',
        'Already-paid reimbursements are listed for reference only and are excluded from payable totals.',
        'Company deed fees and director overrides are issued on separate provisional invoices.',
      ],
    });
  }
  return invoices;
}

/**
 * Provisional director override invoices keyed by stable deal identities.
 * Gross collected basis; never approved pay; never claims payable earnings.
 */
export function buildDirectorInvoices(input: BuildInvoicesInput): CommissionInvoice[] {
  const quotes = scopedPotentials(input);
  const finance = scopedFinance(input.finance ?? [], quotes);
  const directorDeals = resolveDirectorDeals({ ...input, finance });
  const scopedDealIds = new Set(finance.map((row) => row.dealId));
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const scope = scopeLabel(input);
  const scopeId = input.projectId ?? input.showName ?? input.weekStart ?? 'all';

  const byDirector = new Map<string, { collectedCents: number; dealIds: string[] }>();
  for (const row of directorDeals) {
    if (scopedDealIds.size > 0 && !scopedDealIds.has(row.dealId)) continue;
    const bucket = byDirector.get(row.directorName) ?? { collectedCents: 0, dealIds: [] };
    if (bucket.dealIds.includes(row.dealId)) continue;
    bucket.collectedCents += row.amountCollectedCents;
    bucket.dealIds.push(row.dealId);
    byDirector.set(row.directorName, bucket);
  }

  const invoices: CommissionInvoice[] = [];
  for (const [payee, bucket] of [...byDirector.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const rateBps = provisionalDirectorRateBps(bucket.collectedCents);
    const amount = provisionalDirectorOverrideCents(bucket.collectedCents);
    const dealLines: InvoiceLine[] = bucket.dealIds.map((dealId) => {
      const deal = directorDeals.find((row) => row.dealId === dealId)!;
      return {
        earningKey: directorDealEarningKey(dealId),
        kind: 'director_override' as const,
        label: `Deal ${dealId}`,
        detail: `Office-entered collected ${deal.amountCollectedCents}¢`,
        basisCents: deal.amountCollectedCents,
        deductionCents: 0,
        amountCents: null,
        rateStatus: 'provisional' as const,
        payable: false,
      };
    });
    const summary: InvoiceLine = {
      earningKey: directorEarningKey(payee, scopeId),
      kind: 'director_override',
      label: 'Director override (provisional)',
      detail: `Gross office-entered collected ${bucket.collectedCents}¢ × ${(rateBps / 100).toFixed(1)}% across ${bucket.dealIds.length} deal(s)`,
      basisCents: bucket.collectedCents,
      deductionCents: 0,
      amountCents: amount,
      rateStatus: 'provisional',
      payable: false,
    };
    invoices.push({
      invoiceKey: `director:${payee}:${scopeId}`,
      kind: 'director',
      title: 'Director commission invoice (provisional)',
      payee,
      scopeLabel: scope,
      weekStart: input.weekStart ?? null,
      weekEnd: null,
      generatedAt,
      rateStatus: 'provisional',
      paymentGate: 'blocked_provisional',
      lines: [...dealLines, summary],
      subtotalCents: amount,
      payableSubtotalCents: null,
      conflicts: INVOICE_RULE_CONFLICTS.filter((item) => item.id === 'director-override-provisional' || item.id === 'velocity-director-self-bonus'),
      notes: [
        'Director tiers are not confirmed CrewHub business rules. This invoice cannot generate approved payments or claim payable earnings.',
        'Attribution uses stable deal identities (deal UUID), including blank booking IDs.',
      ],
    });
  }
  return invoices;
}

/**
 * Company / project deed fee invoices keyed by deal UUID when available.
 * Provisional $500/deed. Does not apply PAC. Never claims payable earnings.
 */
export function buildDeedFeeInvoices(input: BuildInvoicesInput): CommissionInvoice[] {
  const quotes = scopedPotentials(input);
  const finance = scopedFinance(input.finance ?? [], quotes);
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const scope = scopeLabel(input);
  const project = input.projectId
    ? input.projects?.find((item) => item.id === input.projectId) ?? null
    : null;

  const lines: InvoiceLine[] = [];
  const seen = new Set<string>();

  // Prefer finance deal identities (stable across blank booking IDs).
  for (const row of finance) {
    const deeds = row.paidOffCount + row.mortgagedCount;
    if (deeds <= 0) continue;
    const key = deedEarningKey(row.dealId);
    if (seen.has(key)) continue;
    seen.add(key);
    const quote = quotes.find(
      (item) =>
        item.spreadsheetId === row.spreadsheetId
        && item.sheetId === row.sheetId
        && item.bookingId === row.bookingId,
    );
    lines.push({
      earningKey: key,
      kind: 'deed_fee',
      label: `${quote?.showName ?? 'Deal'} · ${row.bookingId || '(blank booking)'} · ${row.dealId}`,
      detail: `${deeds} deed(s) × provisional $${(PROVISIONAL_SERENITY_DEED_CENTS / 100).toFixed(0)} (PAC stays on sales commission only)`,
      basisCents: deeds * PROVISIONAL_SERENITY_DEED_CENTS,
      deductionCents: 0,
      amountCents: deeds * PROVISIONAL_SERENITY_DEED_CENTS,
      rateStatus: 'provisional',
      payable: false,
    });
  }

  // Potentials with deeds but no finance deal row. Blank booking IDs are ambiguous —
  // never invent deed lines or fall back to manifestId (would duplicate finance deal charges).
  for (const quote of quotes) {
    const deeds = quote.paidOffCount + quote.mortgagedCount;
    if (deeds <= 0) continue;
    if (quote.bookingId === '') continue;
    const dealId = financeDealIdForPotential(quote, finance);
    if (!dealId) continue;
    const key = deedEarningKey(dealId);
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push({
      earningKey: key,
      kind: 'deed_fee',
      label: `${quote.showName} · ${quote.bookingId}`,
      detail: `${deeds} deed(s) × provisional $${(PROVISIONAL_SERENITY_DEED_CENTS / 100).toFixed(0)} (PAC stays on sales commission only)`,
      basisCents: deeds * PROVISIONAL_SERENITY_DEED_CENTS,
      deductionCents: 0,
      amountCents: deeds * PROVISIONAL_SERENITY_DEED_CENTS,
      rateStatus: 'provisional',
      payable: false,
    });
  }

  if (lines.length === 0) return [];

  const kind: InvoiceKind = project ? 'project_deed' : 'company_deed';
  return [{
    invoiceKey: `${kind}:${input.projectId ?? input.showName ?? input.weekStart ?? 'all'}`,
    kind,
    title: project ? 'Project deed fee invoice (provisional)' : 'Company deed fee invoice (provisional)',
    payee: 'Company',
    scopeLabel: scope,
    weekStart: input.weekStart ?? null,
    weekEnd: null,
    generatedAt,
    rateStatus: 'provisional',
    paymentGate: 'blocked_provisional',
    lines,
    subtotalCents: lineAmountSum(lines),
    payableSubtotalCents: null,
    conflicts: INVOICE_RULE_CONFLICTS.filter((item) => item.id === 'deed-fee-vs-pac'),
      notes: [
      'Provisional Serenity/company deed fee. Not an approved payable, does not claim payable earnings, and is not a second PAC deduction.',
      'Deed lines use stable deal UUIDs. Blank booking IDs never invent deed charges from Potential alone.',
    ],
  }];
}

export function buildAllInvoices(input: BuildInvoicesInput): CommissionInvoice[] {
  return [
    ...buildSalesRepInvoices(input),
    ...buildDirectorInvoices(input),
    ...buildDeedFeeInvoices(input),
  ];
}

/** Claim only payable earning keys — provisional/ineligible previews claim none. */
export function claimInvoiceEarnings(
  claimed: ReadonlySet<string>,
  invoice: CommissionInvoice,
): { ok: true; next: Set<string>; keys: string[] } | { ok: false; duplicates: string[] } {
  const keys = claimableEarningKeys(invoice);
  const duplicates = keys.filter((key) => claimed.has(key));
  if (duplicates.length > 0) return { ok: false, duplicates };
  const next = new Set(claimed);
  for (const key of keys) next.add(key);
  return { ok: true, next, keys };
}

/**
 * Local/history helper mirroring issue_commission_invoice.
 * While INVOICE_PAYABLE_CLAIMS_ENABLED is false, archives preview only (no claims).
 */
export function issueInvoice(
  history: readonly IssuedInvoiceRecord[],
  invoice: CommissionInvoice,
  issuedAt: string = new Date().toISOString(),
): { ok: true; record: IssuedInvoiceRecord; history: IssuedInvoiceRecord[] } | { ok: false; reason: string; duplicates?: string[] } {
  const claimsPayable = INVOICE_PAYABLE_CLAIMS_ENABLED && canGenerateApprovedPayment(invoice);
  const claimed = new Set(history.flatMap((row) => row.claimedKeys));
  const claim = claimInvoiceEarnings(claimed, invoice);
  if (claimsPayable && !claim.ok) {
    return { ok: false, reason: 'Duplicate payable earning keys — payment or deduction already issued.', duplicates: claim.duplicates };
  }
  const record: IssuedInvoiceRecord = {
    invoiceId: `${invoice.invoiceKey}:${issuedAt}`,
    issuedAt,
    invoice: { ...invoice, generatedAt: issuedAt },
    claimedKeys: claimsPayable && claim.ok ? claim.keys : [],
    claimsPayable,
  };
  return { ok: true, record, history: [record, ...history] };
}

export function assertApprovedPaymentAllowed(invoice: CommissionInvoice): { ok: true } | { ok: false; reason: string } {
  if (invoice.rateStatus === 'provisional' || invoice.paymentGate === 'blocked_provisional') {
    return { ok: false, reason: 'Provisional commission rates cannot generate approved payments.' };
  }
  if (!canGenerateApprovedPayment(invoice)) {
    return { ok: false, reason: 'Invoice is not eligible for approved payment.' };
  }
  return { ok: true };
}

export function invoiceIssuePayload(invoice: CommissionInvoice): Record<string, unknown> {
  return {
    invoiceKey: invoice.invoiceKey,
    kind: invoice.kind,
    payee: invoice.payee,
    scopeLabel: invoice.scopeLabel,
    rateStatus: invoice.rateStatus,
    paymentGate: invoice.paymentGate,
    weekStart: invoice.weekStart,
    weekEnd: invoice.weekEnd,
    subtotalCents: invoice.subtotalCents,
    payableSubtotalCents: invoice.payableSubtotalCents,
    lines: invoice.lines.map((line) => ({
      earningKey: line.earningKey,
      kind: line.kind,
      label: line.label,
      detail: line.detail,
      basisCents: line.basisCents,
      deductionCents: line.deductionCents,
      amountCents: line.amountCents,
      rateStatus: line.rateStatus,
      payable: line.payable,
      alreadyPaid: line.alreadyPaid ?? false,
    })),
    title: invoice.title,
    notes: invoice.notes,
    conflicts: invoice.conflicts,
    generatedAt: invoice.generatedAt,
  };
}

export function filterInvoiceHistory(
  history: readonly IssuedInvoiceRecord[],
  filter: InvoiceHistoryFilter = {},
): IssuedInvoiceRecord[] {
  const payeeNeedle = filter.payee?.trim().toLowerCase() ?? '';
  const query = filter.query?.trim().toLowerCase() ?? '';
  return history.filter((row) => {
    const invoice = row.invoice;
    if (filter.kind && filter.kind !== 'all' && invoice.kind !== filter.kind) return false;
    if (filter.rateStatus && filter.rateStatus !== 'all' && invoice.rateStatus !== filter.rateStatus) return false;
    if (filter.paymentGate && filter.paymentGate !== 'all' && invoice.paymentGate !== filter.paymentGate) return false;
    if (payeeNeedle && !invoice.payee.toLowerCase().includes(payeeNeedle)) return false;
    if (filter.weekStart && invoice.weekStart !== filter.weekStart) return false;
    if (filter.weekEnd && invoice.weekEnd !== filter.weekEnd) return false;
    if (filter.dateRange && dateRangeIsActive(filter.dateRange)) {
      if (!periodOverlapsDateRange(invoice.weekStart, invoice.weekEnd ?? invoice.weekStart, filter.dateRange)
        && !dayInDateRange(invoice.generatedAt.slice(0, 10), filter.dateRange)) {
        return false;
      }
    }
    if (query) {
      const hay = `${invoice.title} ${invoice.payee} ${invoice.scopeLabel} ${invoice.invoiceKey}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export function uniqueShowNames(potentials: readonly ManifestPotential[]): string[] {
  return [...new Set(potentials.map((row) => row.showName))].sort((a, b) => a.localeCompare(b));
}

export function uniqueWeekStarts(potentials: readonly ManifestPotential[]): string[] {
  return [...new Set(potentials.map((row) => row.weekStart).filter((value): value is string => value !== null))]
    .sort();
}
