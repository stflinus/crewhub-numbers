import { isNetworkFailure } from './auth-errors';
import { BOOKING_COLUMNS, BOOKING_PAGE_SIZE, parseBookingRows, type BookingRow } from './bookings';
import { supabase } from './supabase';

export type BookingLoad =
  | { state: 'ready'; rows: BookingRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

const MAX_PAGES = 100;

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
      const { data, error, status } = await query;
      if (error) {
        const kind = isNetworkFailure({ message: error.message, code: error.code, status }) ? 'network' : 'unavailable';
        return { state: 'error', kind };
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
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
