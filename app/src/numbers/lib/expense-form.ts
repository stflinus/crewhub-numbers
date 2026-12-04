import type { ExpensePayer, ExpenseSubmission } from './parse-expenses';
import { expenseReceiptAttached, normalizeExpenseAmount } from './parse-expenses';
import type { ReportingWeek } from './expense-week';
import {
  EXPENSE_ITEM_CHOICES,
  EXPENSE_ITEM_OTHER,
  FIELD_LOCATION,
  REIMBURSEMENT_ROW_COUNT,
  reimbursementRowField,
  type ReimbursementPdfModel,
  type ReimbursementPdfRow,
} from './reimbursement-pdf';

export interface PreparedExpenseRow {
  index: number;
  lineId: string | null;
  spentOn: string;
  item: string;
  details: string;
  amount: string;
  payer: ExpensePayer;
}

export interface PreparedExpenseForm {
  contractorName: string;
  reportDate: string | null;
  location: string | null;
  signature: string | null;
  signedOn: string | null;
  rows: PreparedExpenseRow[];
}

export interface ExpenseSignatureStamp {
  name: string;
  date: string;
}

export function normalizeExpenseDate(value: string): string | null {
  const text = value.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!iso && !us) return null;
  const year = iso ? iso[1] : us![3];
  const month = (iso ? iso[2] : us![1]).padStart(2, '0');
  const day = (iso ? iso[3] : us![2]).padStart(2, '0');
  const normalized = `${year}-${month}-${day}`;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) {
    return null;
  }
  return normalized;
}

export function blankLineIds(count = REIMBURSEMENT_ROW_COUNT): (string | null)[] {
  return Array.from({ length: count }, () => null);
}

function personalLines(submission: ExpenseSubmission | null) {
  if (!submission || submission.declaration === 'none') return [];
  return submission.lines.filter((line) => line.payer === 'personal');
}

export function lineIdsForSubmission(submission: ExpenseSubmission | null, rowCount: number): (string | null)[] {
  const ids = blankLineIds(rowCount);
  personalLines(submission).forEach((line, index) => {
    if (index < ids.length) ids[index] = line.lineId;
  });
  return ids;
}

export function reimbursementRowsFromSubmission(submission: ExpenseSubmission | null): ReimbursementPdfRow[] {
  const source = personalLines(submission);
  const count = Math.max(REIMBURSEMENT_ROW_COUNT, source.length);
  return Array.from({ length: count }, (_, index) => {
    const line = source[index];
    if (!line) {
      return { spentOn: '', item: '', details: '', amount: '', payer: 'personal' as const, receiptAttached: false };
    }
    return {
      spentOn: line.spentOn,
      item: line.item,
      details: line.details,
      amount: line.amount,
      payer: 'personal' as const,
      receiptAttached: expenseReceiptAttached(line.receipts),
    };
  });
}

export function reimbursementModelFor(input: {
  contractorName: string;
  submission: ExpenseSubmission | null;
  lockAll: boolean;
}): ReimbursementPdfModel {
  const rows = reimbursementRowsFromSubmission(input.submission);
  const savedName = input.submission?.formContractorName?.trim() ?? '';
  const filed = input.lockAll;
  return {
    contractorName: filed && savedName ? savedName : input.contractorName,
    reportDate: filed ? (input.submission?.reportDate ?? '') : '',
    location: input.submission?.location ?? '',
    signature: filed ? (input.submission?.signature ?? '') : '',
    signedOn: filed ? (input.submission?.signedOn ?? '') : '',
    rows,
    lockAll: input.lockAll,
    lockRows: input.submission?.declaration === 'none',
  };
}

/** The PDF stored at submit shows the signature and the Chicago submission date. A draft does not. */
export function reimbursementArchiveModel(input: {
  contractorName: string;
  submission: ExpenseSubmission | null;
  lockAll: boolean;
  stamp?: ExpenseSignatureStamp | null;
}): ReimbursementPdfModel {
  const model = reimbursementModelFor(input);
  if (!input.lockAll || !input.stamp) return model;
  return {
    ...model,
    reportDate: input.stamp.date,
    signature: input.stamp.name,
    signedOn: input.stamp.date,
  };
}

export function expenseReceiptLabel(index: number, item: string): string {
  const line = `Line ${index + 1}`;
  const name = item.trim();
  return name ? `${line} — ${name}.` : `${line}.`;
}

/**
 * Receipt controls belong to a row the rep has started, or to a row that already
 * has a stored receipt. `occupied` is null until the form reports which rows have text.
 */
export function expenseReceiptRowVisible(occupied: boolean | null, hasLine: boolean, hasReceipt: boolean): boolean {
  if (hasReceipt) return true;
  if (occupied === null) return hasLine;
  return occupied;
}

function expenseItemText(choice: string, other: string): string {
  const selected = choice.trim();
  if (!selected) return '';
  if (selected === EXPENSE_ITEM_OTHER) return other.trim();
  if (!(EXPENSE_ITEM_CHOICES as readonly string[]).includes(selected)) {
    throw new Error('Choose an expense item.');
  }
  return selected;
}

function fieldText(fields: Record<string, string | boolean>, name: string): string {
  const value = fields[name];
  return typeof value === 'string' ? value : '';
}

function contractorField(value: string): string {
  const text = value.trim();
  if (text.length > 120) throw new Error('The contractor name must be 120 characters or less.');
  return text;
}

function optionalHeader(value: string, max: number, label: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (text.length > max) throw new Error(`${label} must be ${max} characters or less.`);
  return text;
}

function requireDate(value: string, label: string, today: string): string {
  const date = normalizeExpenseDate(value);
  if (!date) throw new Error(`Enter the ${label} as YYYY-MM-DD.`);
  if (date > today) throw new Error(`The ${label} cannot be in the future.`);
  return date;
}

/**
 * Reads AcroForm widget values into the structured expense draft.
 * Receipt checkboxes are not accepted from the PDF; stored files decide that flag.
 */
export function prepareExpenseForm(input: {
  fields: Record<string, string | boolean>;
  lineIds: readonly (string | null)[];
  week: ReportingWeek;
  today: string;
  declaration: 'lines' | 'none';
  intent: 'draft' | 'submit';
  profileName: string;
  signatureStamp?: ExpenseSignatureStamp | null;
}): PreparedExpenseForm {
  const contractorName = contractorField(input.profileName);
  if (!contractorName) throw new Error('The signed-in profile needs a name before this reimbursement can be saved.');
  const location = optionalHeader(fieldText(input.fields, FIELD_LOCATION), 120, 'Location');
  let signature: string | null = null;
  let reportDate: string | null = null;
  let signedOn: string | null = null;

  const rows: PreparedExpenseRow[] = [];
  if (input.declaration === 'none') {
    const count = Math.max(REIMBURSEMENT_ROW_COUNT, input.lineIds.length);
    for (let index = 0; index < count; index += 1) {
      const filled = [
        fieldText(input.fields, reimbursementRowField(index, 'date')),
        fieldText(input.fields, reimbursementRowField(index, 'item')),
        fieldText(input.fields, reimbursementRowField(index, 'item_other')),
        fieldText(input.fields, reimbursementRowField(index, 'details')),
        fieldText(input.fields, reimbursementRowField(index, 'amount')),
      ].some((value) => value.trim() !== '');
      if (filled) throw new Error('No expenses this week cannot include expense lines.');
    }
  }
  if (input.declaration === 'lines') {
    const count = Math.max(REIMBURSEMENT_ROW_COUNT, input.lineIds.length);
    for (let index = 0; index < count; index += 1) {
      const spentRaw = fieldText(input.fields, reimbursementRowField(index, 'date'));
      const itemRaw = fieldText(input.fields, reimbursementRowField(index, 'item'));
      const otherRaw = fieldText(input.fields, reimbursementRowField(index, 'item_other'));
      const detailsRaw = fieldText(input.fields, reimbursementRowField(index, 'details'));
      const amountRaw = fieldText(input.fields, reimbursementRowField(index, 'amount'));
      const blank = [spentRaw, itemRaw, otherRaw, detailsRaw, amountRaw].every((value) => value.trim() === '');
      if (blank) continue;
      const spentOn = normalizeExpenseDate(spentRaw);
      if (!spentOn || spentOn < input.week.weekStart || spentOn > input.week.weekEnd) {
        throw new Error('Each expense date must fall in this reporting week.');
      }
      const item = expenseItemText(itemRaw, otherRaw);
      const details = detailsRaw.trim();
      const amount = normalizeExpenseAmount(amountRaw.trim().replace(/[$,]/g, ''));
      if (!item || !details || !amount) throw new Error('Each expense needs an item, a description, and an amount.');
      if (item.length > 80) throw new Error('Each expense item must be 80 characters or less.');
      if (details.length > 500) throw new Error('Each description must be 500 characters or less.');
      rows.push({
        index,
        lineId: input.lineIds[index] ?? null,
        spentOn,
        item,
        details,
        amount,
        payer: 'personal',
      });
    }
  }

  if (input.intent === 'submit') {
    const stampedName = input.signatureStamp ? optionalHeader(input.signatureStamp.name, 120, 'The signature') : null;
    if (!input.signatureStamp || !stampedName) throw new Error('Confirm the signature before submitting.');
    signature = stampedName;
    signedOn = requireDate(input.signatureStamp.date, 'signature date', input.today);
    reportDate = requireDate(input.signatureStamp.date, 'submission date', input.today);
    if (!location) {
      throw new Error('The reimbursement form needs a report date, location, signature, and signature date.');
    }
    if (input.declaration === 'lines' && rows.length < 1) {
      throw new Error('Record an expense or declare that there are none.');
    }
  }
  if (input.declaration === 'lines' && rows.length > 0 && !location) {
    throw new Error('Enter a location before recording expenses.');
  }

  return { contractorName, reportDate, location, signature, signedOn, rows };
}

export interface ExpenseRecordApi {
  saveExpenseDraft(input: {
    weekStart: string;
    declaration: 'lines' | 'none';
    contractorName: string;
    reportDate: string | null;
    location: string | null;
    signature: string | null;
    signedOn: string | null;
  }): Promise<ExpenseSubmission>;
  addExpenseLine(input: {
    submissionId: string;
    payer: ExpensePayer;
    amount: string;
    details: string;
    spentOn: string;
    item: string;
  }): Promise<ExpenseSubmission>;
  updateExpenseLine(input: {
    lineId: string;
    payer: ExpensePayer;
    amount: string;
    details: string;
    spentOn: string;
    item: string;
  }): Promise<ExpenseSubmission>;
  removeExpenseLine(lineId: string): Promise<ExpenseSubmission>;
}

/**
 * Writes the PDF header and rows onto the one draft for that week.
 * Existing line ids are updated. New rows are inserted once. Missing rows are removed after the inserts.
 */
export async function syncExpenseRecords(
  api: ExpenseRecordApi,
  input: {
    weekStart: string;
    declaration: 'lines' | 'none';
    prepared: PreparedExpenseForm;
  },
): Promise<ExpenseSubmission> {
  let saved = await api.saveExpenseDraft({
    weekStart: input.weekStart,
    declaration: input.declaration,
    contractorName: input.prepared.contractorName,
    reportDate: input.prepared.reportDate,
    location: input.prepared.location,
    signature: input.prepared.signature,
    signedOn: input.prepared.signedOn,
  });
  if (input.declaration === 'none') return saved;
  for (const row of input.prepared.rows) {
    const payload = {
      payer: row.payer,
      amount: row.amount,
      details: row.details,
      spentOn: row.spentOn,
      item: row.item,
    };
    if (row.lineId && saved.lines.some((line) => line.lineId === row.lineId)) {
      saved = await api.updateExpenseLine({ ...payload, lineId: row.lineId });
    } else {
      const before = new Set(saved.lines.map((line) => line.lineId));
      saved = await api.addExpenseLine({ ...payload, submissionId: saved.submissionId });
      const created = saved.lines.find((line) => !before.has(line.lineId));
      if (!created) throw new Error('The expense line could not be saved.');
      row.lineId = created.lineId;
    }
  }
  const kept = new Set(input.prepared.rows.map((row) => row.lineId).filter((id): id is string => id !== null));
  for (const line of saved.lines) {
    if (line.payer !== 'personal') continue;
    if (!kept.has(line.lineId)) saved = await api.removeExpenseLine(line.lineId);
  }
  return saved;
}
