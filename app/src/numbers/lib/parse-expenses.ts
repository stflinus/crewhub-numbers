export const EXPENSE_RULES =
  'A reimbursement is on time when it is submitted by Friday 5:00 PM America/Chicago. A later submission is late and is still accepted. Friday’s civil date is not a reminder day. A reminder begins five days after that Friday when the week still has no submitted form. Access locks twelve days after that Friday. The first owed Friday is December 4, 2026. Submitting expenses, or declaring no expenses, unlocks immediately. A submitted form and its receipts cannot be edited. Additional expenses, including expenses in the same week, go on a separate form. Unlocking does not approve a reimbursement. Support or an admin gives first approval. Mike gives final approval. Every expense line needs a stored receipt. A receipt is a PDF, JPG, or PNG file of 10 MB or less. Renaming a file does not change its type. A no-expenses declaration cannot include a receipt.';

export const EXPENSE_UNRESOLVED_RULES =
  'Travel-manager reimbursement first approval remains a provisional grant. Support commission first approval remains provisional.';

export type ExpenseDeclaration = 'lines' | 'none';
export type ExpenseStatus = 'draft' | 'submitted' | 'first_approved' | 'final_approved';
export type ExpensePayer = 'company' | 'personal';
export type ExpenseEventAction = 'submitted' | 'first_approved' | 'final_approved' | 'returned';

export interface ExpenseReceipt {
  receiptId: string;
  fileName: string;
  storagePath: string | null;
}

export interface ExpenseLine {
  lineId: string;
  payer: ExpensePayer;
  amount: string;
  details: string;
  spentOn: string;
  item: string;
  showId: string | null;
  showName: string | null;
  projectName: string | null;
  receipts: ExpenseReceipt[];
}

export interface ExpenseEvent {
  eventId: string;
  action: ExpenseEventAction;
  createdAt: string;
  actorCode: string;
  note: string | null;
}

export interface ExpensePayment {
  amount: string;
  paidOn: string;
  recordedByCode: string;
}

export interface PaidReimbursement {
  submissionId: string;
  employeeCode: string;
  weekStart: string;
  weekEnd: string;
  amount: string;
  paidOn: string;
  recordedByCode: string;
}

export interface ExpenseSubmission {
  submissionId: string;
  weekStart: string;
  weekEnd: string;
  declaration: ExpenseDeclaration;
  status: ExpenseStatus;
  submittedAt: string | null;
  onTime: boolean | null;
  employeeId: string;
  employeeCode: string;
  contractorName: string;
  formContractorName: string | null;
  reportDate: string | null;
  location: string | null;
  signature: string | null;
  signedOn: string | null;
  formPdfPath: string | null;
  formStored: boolean;
  returnReason: string | null;
  payment: ExpensePayment | null;
  lines: ExpenseLine[];
  events: ExpenseEvent[];
}

export interface ExpenseShow {
  showId: string;
  showName: string;
}

export interface ExpenseComplianceWeek {
  weekStart: string;
  weekEnd: string;
  daysOverdue: number;
}

export interface ExpenseCompliance {
  locked: boolean;
  reminders: ExpenseComplianceWeek[];
  locks: ExpenseComplianceWeek[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d+\.\d{2}$/;

export function expenseStatusText(status: ExpenseStatus, declaration: ExpenseDeclaration): string {
  if (status === 'draft') return 'Draft. Not submitted.';
  if (status === 'submitted') return 'Submitted. This is not an approved reimbursement.';
  if (status === 'first_approved') {
    return declaration === 'none'
      ? 'First approval recorded for a week with no expenses. This is not final approval and is not a reimbursement.'
      : 'First approval recorded. This is not final approval and is not an approved reimbursement.';
  }
  return declaration === 'none'
    ? 'Final approval recorded for a week with no expenses. There is no reimbursement.'
    : 'Final approval recorded. Personal lines are the approved reimbursement. Company-paid lines stay company-paid.';
}

function withDeadline(text: string, onTime: boolean | null | undefined, status: ExpenseStatus): string {
  if (status === 'draft' || onTime == null) return text;
  return `${text} ${onTime ? 'Filed by Friday 5:00 PM Central.' : 'Filed after Friday 5:00 PM Central.'}`;
}

export function expenseSubmissionStatusText(submission: Pick<ExpenseSubmission, 'status' | 'declaration' | 'lines'> & Partial<Pick<ExpenseSubmission, 'payment' | 'returnReason' | 'onTime'>>): string {
  if (submission.payment) {
    return withDeadline(`Paid ${submission.payment.amount} on ${submission.payment.paidOn}. Recorded by ${submission.payment.recordedByCode}.`, submission.onTime, submission.status);
  }
  if (submission.status === 'draft' && submission.returnReason) {
    return `Returned for correction: ${submission.returnReason} This week is not filed.`;
  }
  if (submission.status !== 'final_approved' || submission.declaration !== 'lines') {
    return withDeadline(expenseStatusText(submission.status, submission.declaration), submission.onTime, submission.status);
  }
  const personal = submission.lines.some((line) => line.payer === 'personal');
  const company = submission.lines.some((line) => line.payer === 'company');
  if (personal && company) {
    return withDeadline('Final approval recorded. Personal lines are the approved reimbursement. Company-paid lines stay company-paid.', submission.onTime, submission.status);
  }
  if (company) {
    return withDeadline('Final approval recorded. Company-paid lines stay company-paid and are not a reimbursement.', submission.onTime, submission.status);
  }
  return withDeadline('Final approval recorded. Personal lines are the approved reimbursement.', submission.onTime, submission.status);
}

export function expenseReceiptAttached(receipts: readonly { receiptId: string }[]): boolean {
  return receipts.length > 0;
}

export function expenseAmountCents(amount: string): number | null {
  if (!AMOUNT.test(amount)) return null;
  const cents = Number(amount.replace('.', ''));
  return cents > 0 ? cents : null;
}

export function normalizeExpenseAmount(value: string): string | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount = `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
  return expenseAmountCents(amount) === null ? null : amount;
}

/** USD display for an expense amount. The stored value stays a plain decimal. */
export function formatExpenseAmount(value: string): string | null {
  const normalized = normalizeExpenseAmount(value.trim().replace(/[$,]/g, ''));
  if (!normalized) return null;
  const [dollars, cents] = normalized.split('.');
  const grouped = dollars.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${grouped}.${cents}`;
}

function centsText(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function expenseLinesTotal(amounts: readonly string[]): string {
  return centsText(amounts.reduce((sum, amount) => sum + (expenseAmountCents(amount) ?? 0), 0));
}

export function expensePayerTotal(lines: readonly Pick<ExpenseLine, 'payer' | 'amount'>[], payer: ExpensePayer): string {
  return expenseLinesTotal(lines.filter((line) => line.payer === payer).map((line) => line.amount));
}

export function expenseEventLabel(action: ExpenseEventAction): string {
  if (action === 'submitted') return 'Submitted';
  if (action === 'first_approved') return 'First approval';
  if (action === 'returned') return 'Returned for correction';
  return 'Final approval';
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} is not a record`);
  }
  return value as Record<string, unknown>;
}

function textValue(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} is missing`);
  return value;
}

function optionalText(value: unknown, label: string): string | null {
  if (value === null) return null;
  return textValue(value, label);
}

function storedContractorName(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > 120) throw new Error('contractor name on the form is missing');
  return value;
}

function optionalDate(value: unknown, label: string): string | null {
  if (value === null) return null;
  const text = textValue(value, label);
  if (!DATE.test(text)) throw new Error(`${label} is not a calendar date`);
  return text;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  const text = textValue(value, label);
  if (!(allowed as readonly string[]).includes(text)) throw new Error(`${label} is not valid`);
  return text as T;
}

function receipt(value: unknown): ExpenseReceipt {
  const row = objectValue(value, 'receipt');
  return {
    receiptId: textValue(row.receiptId, 'receipt id'),
    fileName: textValue(row.fileName, 'receipt file name'),
    storagePath: optionalText(row.storagePath, 'receipt path'),
  };
}

function line(value: unknown): ExpenseLine {
  const row = objectValue(value, 'expense line');
  const amount = textValue(row.amount, 'expense amount');
  if (!AMOUNT.test(amount) || Number(amount) <= 0) throw new Error('expense amount is not valid');
  if (!Array.isArray(row.receipts)) throw new Error('expense receipts are missing');
  const spentOn = optionalDate(row.spentOn, 'expense date');
  if (spentOn === null) throw new Error('expense date is missing');
  return {
    lineId: textValue(row.lineId, 'expense line id'),
    payer: oneOf(row.payer, ['company', 'personal'] as const, 'expense payer'),
    amount,
    details: textValue(row.details, 'expense details'),
    spentOn,
    item: textValue(row.item, 'expense item'),
    showId: optionalText(row.showId, 'expense show'),
    showName: optionalText(row.showName, 'expense show name'),
    projectName: optionalText(row.projectName, 'expense project'),
    receipts: row.receipts.map(receipt),
  };
}

function event(value: unknown): ExpenseEvent {
  const row = objectValue(value, 'expense history');
  return {
    eventId: textValue(row.eventId, 'expense history id'),
    action: oneOf(row.action, ['submitted', 'first_approved', 'final_approved', 'returned'] as const, 'expense history action'),
    createdAt: textValue(row.createdAt, 'expense history time'),
    actorCode: textValue(row.actorCode, 'expense history actor'),
    note: row.note == null ? null : textValue(row.note, 'expense history note'),
  };
}

function payment(value: unknown): ExpensePayment {
  const row = objectValue(value, 'reimbursement payment');
  const amount = textValue(row.amount, 'reimbursement payment amount');
  const paidOn = optionalDate(row.paidOn, 'payment date');
  if (!AMOUNT.test(amount)) throw new Error('reimbursement payment amount is not valid');
  if (!paidOn) throw new Error('payment date is missing');
  return {
    amount,
    paidOn,
    recordedByCode: textValue(row.recordedByCode, 'payment recorder'),
  };
}

export function interpretExpenseSubmission(value: unknown): ExpenseSubmission {
  const row = objectValue(value, 'expense submission');
  const weekStart = textValue(row.weekStart, 'expense week');
  const weekEnd = textValue(row.weekEnd, 'expense week end');
  if (!DATE.test(weekStart) || !DATE.test(weekEnd)) throw new Error('expense week is not a calendar date');
  if (!Array.isArray(row.lines) || !Array.isArray(row.events)) throw new Error('expense submission is incomplete');
  return {
    submissionId: textValue(row.submissionId, 'expense submission id'),
    weekStart,
    weekEnd,
    declaration: oneOf(row.declaration, ['lines', 'none'] as const, 'expense declaration'),
    status: oneOf(row.status, ['draft', 'submitted', 'first_approved', 'final_approved'] as const, 'expense status'),
    submittedAt: optionalText(row.submittedAt, 'expense submitted time'),
    onTime: row.onTime === true ? true : row.onTime === false ? false : null,
    employeeId: textValue(row.employeeId, 'expense employee'),
    employeeCode: textValue(row.employeeCode, 'expense employee code'),
    contractorName: textValue(row.contractorName, 'contractor name'),
    formContractorName: storedContractorName(row.formContractorName),
    reportDate: optionalDate(row.reportDate, 'report date'),
    location: optionalText(row.location, 'location'),
    signature: optionalText(row.signature, 'contractor signature'),
    signedOn: optionalDate(row.signedOn, 'signature date'),
    formPdfPath: row.formPdfPath == null ? null : textValue(row.formPdfPath, 'completed form'),
    formStored: row.formStored === true,
    returnReason: row.returnReason == null ? null : textValue(row.returnReason, 'correction reason'),
    payment: row.payment == null ? null : payment(row.payment),
    lines: row.lines.map(line),
    events: row.events.map(event),
  };
}

export function interpretPaidReimbursements(value: unknown): PaidReimbursement[] {
  if (!Array.isArray(value)) throw new Error('paid reimbursements are not a list');
  return value.map((item) => {
    const row = objectValue(item, 'paid reimbursement');
    const amount = textValue(row.amount, 'paid reimbursement amount');
    const weekStart = textValue(row.weekStart, 'paid reimbursement week');
    const weekEnd = textValue(row.weekEnd, 'paid reimbursement week end');
    const paidOn = optionalDate(row.paidOn, 'payment date');
    if (!AMOUNT.test(amount)) throw new Error('paid reimbursement amount is not valid');
    if (!DATE.test(weekStart) || !DATE.test(weekEnd) || !paidOn) throw new Error('paid reimbursement date is not valid');
    return {
      submissionId: textValue(row.submissionId, 'paid reimbursement id'),
      employeeCode: textValue(row.employeeCode, 'paid reimbursement employee'),
      weekStart,
      weekEnd,
      amount,
      paidOn,
      recordedByCode: textValue(row.recordedByCode, 'payment recorder'),
    };
  });
}

export function interpretExpenseList(value: unknown): ExpenseSubmission[] {
  const rows = Array.isArray(value) ? value : [];
  if (!Array.isArray(value)) throw new Error('expense list is not a list');
  return rows.map(interpretExpenseSubmission);
}

function complianceWeek(value: unknown): ExpenseComplianceWeek {
  const row = objectValue(value, 'expense week standing');
  const weekStart = textValue(row.weekStart, 'expense week');
  const weekEnd = textValue(row.weekEnd, 'expense week end');
  if (!DATE.test(weekStart) || !DATE.test(weekEnd)) throw new Error('expense week is not a calendar date');
  if (typeof row.daysOverdue !== 'number' || !Number.isInteger(row.daysOverdue) || row.daysOverdue < 0) {
    throw new Error('days overdue is not valid');
  }
  return { weekStart, weekEnd, daysOverdue: row.daysOverdue };
}

export function interpretExpenseCompliance(value: unknown): ExpenseCompliance {
  const row = objectValue(value, 'expense compliance');
  if (typeof row.locked !== 'boolean' || !Array.isArray(row.reminders) || !Array.isArray(row.locks)) {
    throw new Error('expense compliance is incomplete');
  }
  return {
    locked: row.locked,
    reminders: row.reminders.map(complianceWeek),
    locks: row.locks.map(complianceWeek),
  };
}

export function interpretExpenseShows(value: unknown): ExpenseShow[] {
  if (!Array.isArray(value)) throw new Error('expense shows are not a list');
  return value.map((item) => {
    const row = objectValue(item, 'expense show');
    return {
      showId: textValue(row.showId, 'expense show id'),
      showName: textValue(row.showName, 'expense show name'),
    };
  });
}
