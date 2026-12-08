import {
  interpretExpenseCompliance,
  interpretExpenseList,
  interpretExpenseShows,
  interpretExpenseSubmission,
  type ExpenseCompliance,
  type ExpenseShow,
  type ExpenseSubmission,
} from '../../../app/src/numbers/lib/parse-expenses';
import { supabase } from './supabase';

export interface ExpenseWorkspace {
  submissions: ExpenseSubmission[];
  review: ExpenseSubmission[];
  shows: ExpenseShow[];
}

function failure(error: { message: string } | null, fallback: string): Error {
  return new Error(error?.message || fallback);
}

export async function loadExpenseWorkspace(): Promise<ExpenseWorkspace> {
  const [mine, review, shows] = await Promise.all([
    supabase.rpc('my_expense_submissions'),
    supabase.rpc('expense_review_queue'),
    supabase.rpc('expense_show_choices'),
  ]);
  if (mine.error) throw failure(mine.error, 'Expenses could not be loaded.');
  if (review.error) throw failure(review.error, 'Expense review could not be loaded.');
  if (shows.error) throw failure(shows.error, 'Shows could not be loaded.');
  return {
    submissions: interpretExpenseList(mine.data),
    review: interpretExpenseList(review.data),
    shows: interpretExpenseShows(shows.data),
  };
}

export async function saveExpenseDraft(input: {
  weekStart: string;
  declaration: 'lines' | 'none';
  contractorName: string;
  reportDate: string | null;
  location: string | null;
  signature: string | null;
  signedOn: string | null;
}): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('save_expense_draft', {
    week_start: input.weekStart,
    declaration: input.declaration,
    report_date: input.reportDate,
    location: input.location,
    signature: input.signature,
    signed_on: input.signedOn,
    form_contractor_name: input.contractorName,
  });
  if (error) throw failure(error, 'The expense week could not be saved.');
  return interpretExpenseSubmission(data);
}

export async function addExpenseLine(input: {
  submissionId: string;
  payer: 'company' | 'personal';
  amount: string;
  details: string;
  spentOn: string;
  item: string;
}): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('add_expense_line', {
    target_submission: input.submissionId,
    payer: input.payer,
    amount: input.amount,
    details: input.details,
    spent_on: input.spentOn,
    item: input.item,
  });
  if (error) throw failure(error, 'The expense line could not be saved.');
  return interpretExpenseSubmission(data);
}

export async function updateExpenseLine(input: {
  lineId: string;
  payer: 'company' | 'personal';
  amount: string;
  details: string;
  spentOn: string;
  item: string;
}): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('update_expense_line', {
    target_line: input.lineId,
    payer: input.payer,
    amount: input.amount,
    details: input.details,
    spent_on: input.spentOn,
    item: input.item,
  });
  if (error) throw failure(error, 'The expense line could not be saved.');
  return interpretExpenseSubmission(data);
}

export async function removeExpenseLine(lineId: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('remove_expense_line', { target_line: lineId });
  if (error) throw failure(error, 'The expense line could not be removed.');
  return interpretExpenseSubmission(data);
}

export async function removeExpenseReceipt(receiptId: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('remove_expense_receipt', { target_receipt: receiptId });
  if (error) throw failure(error, 'The receipt could not be removed.');
  return interpretExpenseSubmission(data);
}

export async function attachExpenseReceipt(lineId: string, storagePath: string, fileName: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('attach_expense_receipt', {
    target_line: lineId,
    storage_path: storagePath,
    file_name: fileName,
  });
  if (error) throw failure(error, 'The receipt could not be attached.');
  return interpretExpenseSubmission(data);
}

export async function saveExpenseFormPdf(submissionId: string, storagePath: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('save_expense_form_pdf', {
    target_submission: submissionId,
    storage_path: storagePath,
  });
  if (error) throw failure(error, 'The completed form could not be saved.');
  return interpretExpenseSubmission(data);
}

export async function submitExpense(submissionId: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('submit_expense', { target_submission: submissionId });
  if (error) throw failure(error, 'The expense week could not be submitted.');
  return interpretExpenseSubmission(data);
}

export async function firstApproveExpense(submissionId: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('first_approve_expense', { target_submission: submissionId });
  if (error) throw failure(error, 'First approval was denied.');
  return interpretExpenseSubmission(data);
}

export async function loadExpenseCompliance(): Promise<ExpenseCompliance> {
  const { data, error } = await supabase.rpc('expense_compliance');
  if (error) throw failure(error, 'Expense reminders could not be loaded.');
  return interpretExpenseCompliance(data);
}

export async function finalApproveExpense(submissionId: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('final_approve_expense', { target_submission: submissionId });
  if (error) throw failure(error, 'Final approval was denied.');
  return interpretExpenseSubmission(data);
}

export async function returnExpenseForCorrection(submissionId: string, reason: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('return_expense_for_correction', {
    target_submission: submissionId,
    reason,
  });
  if (error) throw failure(error, 'The report could not be returned.');
  return interpretExpenseSubmission(data);
}

export async function recordExpensePayment(submissionId: string, amount: string, paidOn: string): Promise<ExpenseSubmission> {
  const { data, error } = await supabase.rpc('record_expense_payment', {
    target_submission: submissionId,
    amount,
    paid_on: paidOn,
  });
  if (error) throw failure(error, 'The reimbursement payment could not be recorded.');
  return interpretExpenseSubmission(data);
}
