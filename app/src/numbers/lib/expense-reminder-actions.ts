import { reimbursementArchiveModel } from './expense-form';
import type { ExpenseSubmission } from './parse-expenses';
import { buildReimbursementPdf } from './reimbursement-pdf';

/** A week is filed when any non-draft submission exists for that Friday. */
export function filedSubmissionForWeek(
  submissions: readonly ExpenseSubmission[],
  weekEnd: string,
): ExpenseSubmission | null {
  return submissions.find((item) => item.weekEnd === weekEnd && item.status !== 'draft') ?? null;
}

export function draftSubmissionForWeek(
  submissions: readonly ExpenseSubmission[],
  weekStart: string,
): ExpenseSubmission | null {
  return submissions.find((item) => item.weekStart === weekStart && item.status === 'draft') ?? null;
}

/**
 * Files a no-expenses declaration for one reporting week using the existing
 * draft/submit path (signature, stored PDF, approval queue). Does not change
 * deadlines, lockout rules, or approval workflow.
 */
export async function fileNoExpensesDeclaration(input: {
  weekStart: string;
  contractorName: string;
  today: string;
  existingDraft: ExpenseSubmission | null;
  saveExpenseDraft: (payload: {
    weekStart: string;
    declaration: 'lines' | 'none';
    contractorName: string;
    reportDate: string | null;
    location: string | null;
    signature: string | null;
    signedOn: string | null;
  }) => Promise<ExpenseSubmission>;
  saveExpenseFormPdf: (submissionId: string, storagePath: string) => Promise<ExpenseSubmission>;
  submitExpense: (submissionId: string) => Promise<ExpenseSubmission>;
  uploadExpenseForm: (bytes: Uint8Array) => Promise<string>;
}): Promise<ExpenseSubmission> {
  const name = input.contractorName.trim();
  if (!name) {
    throw new Error('The signed-in profile needs a name before this week can be filed.');
  }
  const location = (input.existingDraft?.location ?? '').trim() || 'No expenses';
  const saved = await input.saveExpenseDraft({
    weekStart: input.weekStart,
    declaration: 'none',
    contractorName: name,
    reportDate: input.today,
    location,
    signature: name,
    signedOn: input.today,
  });
  const stamp = { name, date: input.today };
  const bytes = await buildReimbursementPdf(
    reimbursementArchiveModel({
      contractorName: name,
      submission: saved,
      lockAll: true,
      stamp,
    }),
  );
  const path = await input.uploadExpenseForm(bytes);
  const archived = await input.saveExpenseFormPdf(saved.submissionId, path);
  return input.submitExpense(archived.submissionId);
}

export function alreadySubmittedMessage(filed: boolean, weekLabel: string): string {
  if (filed) {
    return `${weekLabel} is already filed. The reminder was cleared.`;
  }
  return `${weekLabel} is not filed yet. Complete the form below and submit, or declare no expenses.`;
}
