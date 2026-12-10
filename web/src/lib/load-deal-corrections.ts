import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import {
  isDealCorrectionApproval,
  normalizeBookingIdInput,
  type DealCorrectionApproval,
  type DealCorrectionDraft,
  type TourShowCode,
} from '../../../app/src/numbers/lib/deal-corrections';
import { supabase } from './supabase';

export type ReasonOptionsLoad =
  | { state: 'ready'; reasons: string[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type CorrectionSave =
  | {
      state: 'ready';
      dealId: string;
      approvalStatus: DealCorrectionApproval;
      bookingId: string;
      manifestBookingId: string;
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
  matchBookingId: string;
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
      next_booking_id: normalizeBookingIdInput(draft.bookingId),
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
      || !isDealCorrectionApproval(row.approvalStatus)
      || typeof row.bookingId !== 'string'
      || typeof row.manifestBookingId !== 'string'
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
      bookingId: row.bookingId,
      manifestBookingId: row.manifestBookingId,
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

async function approveRpc(
  name: 'first_approve_deal_correction' | 'team_lead_approve_deal_correction' | 'final_approve_deal_correction',
  dealId: string,
  expected: DealCorrectionApproval,
  unavailable: string,
): Promise<CorrectionApproval> {
  try {
    const { data, error } = await supabase.rpc(name, { target_deal: dealId });
    if (error) return { state: 'error', kind: failureKind(error), message: messageOf(error) };
    const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    if (!row || row.dealId !== dealId || !isDealCorrectionApproval(row.approvalStatus) || row.approvalStatus !== expected) {
      return { state: 'error', kind: 'unavailable', message: unavailable };
    }
    return { state: 'ready', dealId, approvalStatus: expected };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: messageOf(error) };
  }
}

export async function firstApproveDealCorrection(dealId: string): Promise<CorrectionApproval> {
  return approveRpc('first_approve_deal_correction', dealId, 'first_approved', 'First approval could not be saved.');
}

export async function teamLeadApproveDealCorrection(dealId: string): Promise<CorrectionApproval> {
  return approveRpc('team_lead_approve_deal_correction', dealId, 'team_lead_approved', 'Team lead approval could not be saved.');
}

export async function requestDealCorrectionChanges(dealId: string, requestNote: string): Promise<CorrectionApproval> {
  try {
    const { data, error } = await supabase.rpc('request_deal_correction_changes', {
      target_deal: dealId,
      request_note: requestNote.trim(),
    });
    if (error) return { state: 'error', kind: failureKind(error), message: messageOf(error) };
    const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    if (!row || row.dealId !== dealId || row.approvalStatus !== 'pending_reapproval') {
      return { state: 'error', kind: 'unavailable', message: 'Request for changes could not be saved.' };
    }
    return { state: 'ready', dealId, approvalStatus: 'pending_reapproval' };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: messageOf(error) };
  }
}

export async function finalApproveDealCorrection(dealId: string): Promise<CorrectionApproval> {
  return approveRpc('final_approve_deal_correction', dealId, 'final_approved', 'Final approval could not be saved.');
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
        || typeof row.match_booking_id !== 'string'
        || typeof row.show_code !== 'string'
        || typeof row.pop_nq_reason !== 'string'
        || typeof row.sale_price !== 'string'
        || typeof row.salesman_text !== 'string'
        || !isDealCorrectionApproval(row.approval_status)
      ) {
        return { state: 'error', kind: 'unavailable' };
      }
      rows.push({
        dealId: row.deal_id,
        spreadsheetId: row.spreadsheet_id,
        sheetId: row.sheet_id,
        bookingId: row.booking_id,
        matchBookingId: row.match_booking_id,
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
