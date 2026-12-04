import { interpretPaidReimbursements, type PaidReimbursement } from '../../../app/src/numbers/lib/parse-expenses';
import {
  interpretShowProfitLoss,
  type ShowExpenseCategory,
  type ShowProfitLoss,
} from '../../../app/src/numbers/lib/parse-profit-loss';
import { supabase } from './supabase';

export async function loadPaidReimbursements(): Promise<PaidReimbursement[]> {
  const { data, error } = await supabase.rpc('paid_reimbursements');
  if (error) throw new Error(error.message || 'Paid reimbursements could not be loaded.');
  return interpretPaidReimbursements(data);
}

export async function loadShowProfitLoss(): Promise<ShowProfitLoss[]> {
  const { data, error } = await supabase.rpc('show_profit_loss');
  if (error) throw new Error(error.message || 'Show profit and loss could not be loaded.');
  return interpretShowProfitLoss(data);
}

export async function saveShowExpense(
  showId: string,
  category: ShowExpenseCategory,
  amount: string | null,
): Promise<ShowProfitLoss[]> {
  const { data, error } = await supabase.rpc('set_show_expense', {
    p_show_id: showId,
    p_category: category,
    p_amount: amount,
  });
  if (error) throw new Error(error.message || 'The show expense could not be saved.');
  return interpretShowProfitLoss(data);
}
