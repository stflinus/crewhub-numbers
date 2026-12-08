import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import type { DealCorrectionApproval, DealCorrectionDraft, TourShowCode } from '../../../app/src/numbers/lib/deal-corrections';
import { supabase } from './supabase';

export type ReasonOptionsLoad =
  | { state: 'ready'; reasons: string[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type CorrectionSave =
  | {
      state: 'ready';
      dealId: string;
      approvalStatus: DealCorrectionApproval;
      showCode: TourShowCode;
      popNqReason: string;
      salePrice: string;
      manifestShowCode: string;
      manifestPopNqReason: string;
      manifestSalePrice: string;
      representativeIds: string[];
      changeReason: string;
    }
  | { state: 'error'; kind: 'network' | 'unavailable'; message: string };

export type CorrectionApproval =
  | { state: 'ready'; dealId: string; approvalStatus: DealCorrectionApproval }
  | { state: 'error'; kind: 'network' | 'unavailable'; message: string };

export type ReportCorrection = {
  dealId: string;
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  showCode: string;
  popNqReason: string;
  salePrice: string;
  salesmanText: string;
  approvalStatus: DealCorrectionApproval;
};

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  if (error instanceof Error) return error.message;
  return 'The deal correction could not be saved.';
}

export async function loadDealTourReasonOptions(): Promise<ReasonOptionsLoad> {
  try {
    const { data, error } = await supabase.rpc('deal_tour_reason_options');
    if (error) return { state: 'error', kind: failureKind(error) };
    if (!Array.isArray(data)) return { state: 'error', kind: 'unavailable' };
    const reasons: string[] = [];
    for (const row of data) {
      if (!row || typeof row !== 'object') return { state: 'error', kind: 'unavailable' };
      const reason = (row as { reason?: unknown }).reason;
      if (typeof reason !== 'string' || reason.trim() === '') return { state: 'error', kind: 'unavailable' };
      reasons.push(reason.trim());
    }
    return { state: 'ready', reasons };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

export async function saveDealOfficeCorrection(dealId: string, draft: DealCorrectionDraft): Promise<CorrectionSave> {
  try {
    const { data, error } = await supabase.rpc('save_deal_office_correction', {
      target_deal: dealId,
      next_show_code: draft.showCode,
      next_pop_nq_reason: draft.popNqReason,
      next_sale_price: draft.salePrice,
      next_representative_ids: draft.representativeIds,
      next_change_reason: draft.changeReason.trim(),
    });
    if (error) return { state: 'error', kind: failureKind(error), message: messageOf(error) };
    if (!data || typeof data !== 'object') return { state: 'error', kind: 'unavailable', message: 'The deal correction could not be saved.' };
    const row = data as Record<string, unknown>;
    if (
      row.dealId !== dealId
      || (row.approvalStatus !== 'pending_reapproval' && row.approvalStatus !== 'first_approved' && row.approvalStatus !== 'final_approved')
      || typeof row.showCode !== 'string'
      || typeof row.popNqReason !== 'string'
      || typeof row.salePrice !== 'string'
      || typeof row.manifestShowCode !== 'string'
      || typeof row.manifestPopNqReason !== 'string'
      || typeof row.manifestSalePrice !== 'string'
      || !Array.isArray(row.representativeIds)
      || typeof row.changeReason !== 'string'
    ) {
      return { state: 'error', kind: 'unavailable', message: 'The deal correction could not be saved.' };
    }
    return {
      state: 'ready',
      dealId,
      approvalStatus: row.approvalStatus,
      showCode: row.showCode as TourShowCode,
      popNqReason: row.popNqReason,
      salePrice: row.salePrice,
      manifestShowCode: row.manifestShowCode,
      manifestPopNqReason: row.manifestPopNqReason,
      manifestSalePrice: row.manifestSalePrice,
      representativeIds: row.representativeIds.filter((id): id is string => typeof id === 'string'),
      changeReason: row.changeReason,
    };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: messageOf(error) };
  }
}

export async function firstApproveDealCorrection(dealId: string): Promise<CorrectionApproval> {
  try {
    const { data, error } = await supabase.rpc('first_approve_deal_correction', { target_deal: dealId });
    if (error) return { state: 'error', kind: failureKind(error), message: messageOf(error) };
    if (!data || typeof data !== 'object' || (data as { dealId?: unknown }).dealId !== dealId) {
      return { state: 'error', kind: 'unavailable', message: 'First approval could not be saved.' };
    }
    return { state: 'ready', dealId, approvalStatus: 'first_approved' };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: messageOf(error) };
  }
}

export async function finalApproveDealCorrection(dealId: string): Promise<CorrectionApproval> {
  try {
    const { data, error } = await supabase.rpc('final_approve_deal_correction', { target_deal: dealId });
    if (error) return { state: 'error', kind: failureKind(error), message: messageOf(error) };
    if (!data || typeof data !== 'object' || (data as { dealId?: unknown }).dealId !== dealId) {
      return { state: 'error', kind: 'unavailable', message: 'Final approval could not be saved.' };
    }
    return { state: 'ready', dealId, approvalStatus: 'final_approved' };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: messageOf(error) };
  }
}

export async function loadActiveDealOfficeCorrections(): Promise<
  { state: 'ready'; rows: ReportCorrection[] } | { state: 'error'; kind: 'network' | 'unavailable' }
> {
  try {
    const { data, error } = await supabase.rpc('active_deal_office_corrections');
    if (error) return { state: 'error', kind: failureKind(error) };
    if (!Array.isArray(data)) return { state: 'error', kind: 'unavailable' };
    const rows: ReportCorrection[] = [];
    for (const entry of data) {
      if (!entry || typeof entry !== 'object') return { state: 'error', kind: 'unavailable' };
      const row = entry as Record<string, unknown>;
      if (
        typeof row.deal_id !== 'string'
        || typeof row.spreadsheet_id !== 'string'
        || typeof row.sheet_id !== 'number'
        || typeof row.booking_id !== 'string'
        || typeof row.show_code !== 'string'
        || typeof row.pop_nq_reason !== 'string'
        || typeof row.sale_price !== 'string'
        || typeof row.salesman_text !== 'string'
        || (row.approval_status !== 'pending_reapproval' && row.approval_status !== 'first_approved' && row.approval_status !== 'final_approved')
      ) {
        return { state: 'error', kind: 'unavailable' };
      }
      rows.push({
        dealId: row.deal_id,
        spreadsheetId: row.spreadsheet_id,
        sheetId: row.sheet_id,
        bookingId: row.booking_id,
        showCode: row.show_code,
        popNqReason: row.pop_nq_reason,
        salePrice: row.sale_price,
        salesmanText: row.salesman_text,
        approvalStatus: row.approval_status,
      });
    }
    return { state: 'ready', rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
