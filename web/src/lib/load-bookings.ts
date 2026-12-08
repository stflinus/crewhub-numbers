import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import {
  BOOKING_COLUMNS,
  BOOKING_PAGE_SIZE,
  parseBookingRows,
  type BookingRow,
} from '../../../app/src/numbers/lib/bookings';
import { supabase } from './supabase';

export type BookingLoad =
  | { state: 'ready'; rows: BookingRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

const MAX_PAGES = 100;

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

/**
 * Loads master manifest bookings whose event ends on or after `since` (every booking when null).
 * Row access is decided by the database: admin and support read every row.
 */
export async function loadBookings(since: string | null): Promise<BookingLoad> {
  const rows: BookingRow[] = [];
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      let query = supabase
        .from('master_manifest')
        .select(BOOKING_COLUMNS)
        .order('event_start', { ascending: false, nullsFirst: false })
        .order('row_id', { ascending: true })
        .range(page * BOOKING_PAGE_SIZE, (page + 1) * BOOKING_PAGE_SIZE - 1);
      if (since !== null) {
        query = query.gte('event_end', since);
      }
      const { data, error } = await query;
      if (error) {
        return { state: 'error', kind: failureKind(error) };
      }
      const parsed = parseBookingRows(data);
      if (!parsed) {
        return { state: 'error', kind: 'unavailable' };
      }
      rows.push(...parsed);
      if (parsed.length < BOOKING_PAGE_SIZE) {
        return { state: 'ready', rows };
      }
    }
    return { state: 'ready', rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
