import { isNetworkFailure } from './auth-errors';
import {
  parseManagedBookingRows,
  type ConvertToDealDraft,
  type ManagedBookingRow,
  type ManualBookingDraft,
} from './booking-management';
import { normalizeBookingIdInput } from './deal-corrections';
import { supabase } from './supabase';

export type ManagedBookingLoad =
  | { state: 'ready'; rows: ManagedBookingRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type BookingWriteResult =
  | { state: 'ready'; tourId: string; dealId: string | null }
  | { state: 'error'; kind: 'network' | 'duplicate' | 'unavailable'; message: string };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

function writeError(error: { message?: string; code?: string } | null): BookingWriteResult {
  const message = error?.message || 'The booking could not be saved.';
  if (/already exists|duplicate/i.test(message) || error?.code === '23505') {
    return { state: 'error', kind: 'duplicate', message };
  }
  return {
    state: 'error',
    kind: isNetworkFailure({ message: error?.message, code: error?.code }) ? 'network' : 'unavailable',
    message,
  };
}

export async function loadManagedBookings(since: string | null): Promise<ManagedBookingLoad> {
  try {
    const { data, error } = await supabase.rpc('list_managed_bookings', {
      since_date: since,
    });
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const parsed = parseManagedBookingRows(data);
    if (!parsed) return { state: 'error', kind: 'unavailable' };
    return { state: 'ready', rows: parsed };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

export async function saveManualBooking(draft: ManualBookingDraft): Promise<BookingWriteResult> {
  try {
    const { data, error } = await supabase.rpc('save_manual_booking', {
      payload: {
        tourId: draft.tourId,
        showId: draft.showId,
        spreadsheetId: draft.spreadsheetId.trim(),
        sheetId: draft.sheetId.trim(),
        eventName: draft.eventName.trim(),
        bookingId: normalizeBookingIdInput(draft.bookingId),
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        email: draft.email.trim(),
        cell: draft.cell.trim(),
        location: draft.location.trim(),
        appointmentTime: draft.appointmentTime.trim(),
        resortName: draft.resortName.trim(),
        callerName: draft.callerName.trim(),
        team: draft.team.trim(),
        bookingDate: draft.bookingDate.trim(),
        confCxl: draft.confCxl.trim(),
        showCode: draft.showCode,
        salesman: draft.salesman.trim(),
        amount: draft.amount.trim(),
        notes: draft.notes.trim(),
        popNqReason: draft.popNqReason.trim(),
        representativeIds: draft.representativeIds.map((id) => id.trim()).filter((id) => id !== ''),
      },
    });
    if (error) return writeError(error);
    const row = data as { tourId?: string; dealId?: string | null } | null;
    if (!row?.tourId) return { state: 'error', kind: 'unavailable', message: 'The booking response was invalid.' };
    return { state: 'ready', tourId: row.tourId, dealId: typeof row.dealId === 'string' ? row.dealId : null };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: 'The booking could not be saved.' };
  }
}

export async function claimManifestBooking(rowId: string): Promise<BookingWriteResult> {
  try {
    const { data, error } = await supabase.rpc('claim_manifest_booking', {
      manifest_row_id: rowId,
    });
    if (error) return writeError(error);
    const row = data as { tourId?: string } | null;
    if (!row?.tourId) return { state: 'error', kind: 'unavailable', message: 'The booking could not be claimed.' };
    return { state: 'ready', tourId: row.tourId, dealId: null };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: 'The booking could not be claimed.' };
  }
}

export async function convertTourToWrittenDeal(
  tourId: string,
  draft: ConvertToDealDraft,
): Promise<BookingWriteResult> {
  try {
    const { data, error } = await supabase.rpc('convert_tour_to_written_deal', {
      target_tour: tourId,
      next_show_code: draft.showCode,
      next_sale_price: draft.salePrice.trim(),
      next_representative_ids: draft.representativeIds.map((id) => id.trim()).filter((id) => id !== ''),
      next_pop_nq_reason: draft.popNqReason.trim(),
    });
    if (error) return writeError(error);
    const row = data as { tourId?: string; dealId?: string } | null;
    if (!row?.tourId || !row.dealId) {
      return { state: 'error', kind: 'unavailable', message: 'The written deal could not be created.' };
    }
    return { state: 'ready', tourId: row.tourId, dealId: row.dealId };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: 'The written deal could not be created.' };
  }
}
