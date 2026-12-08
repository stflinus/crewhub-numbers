import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Spinner } from '../components/ui';
import { loadBookings } from '../lib/load-bookings';
import {
  BOOKING_STATUSES,
  BOOKING_WINDOWS,
  bookingChoices,
  bookingStatus,
  bookingStatusLabel,
  bookingSummary,
  centralToday,
  clearedBookingFilters,
  clientName,
  eventDates,
  formatDay,
  groupByEvent,
  matchingBookings,
  windowStart,
  type BookingFilters,
  type BookingRow,
  type BookingStatus,
  type BookingWindow,
} from '../../../app/src/numbers/lib/bookings';

type BookingState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; rows: BookingRow[]; loadedWindow: BookingWindow };

function statusClass(status: Exclude<BookingStatus, 'all'>): string {
  if (status === 'showed') return 'badge badge-blue';
  if (status === 'confirmed') return 'badge badge-green';
  if (status === 'cancelled') return 'badge badge-red';
  return 'badge badge-amber';
}

export default function Bookings() {
  const [filters, setFilters] = useState<BookingFilters>(clearedBookingFilters);
  const [state, setState] = useState<BookingState>({ status: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const today = centralToday();

  const load = useCallback(async (window: BookingWindow) => {
    setState({ status: 'loading' });
    const result = await loadBookings(windowStart(window, centralToday()));
    if (result.state === 'error') {
      setState({
        status: 'error',
        message:
          result.kind === 'network'
            ? 'Could not load bookings. Check your connection and try again.'
            : 'The bookings could not be shown.',
      });
      return;
    }
    setState({ status: 'ready', rows: result.rows, loadedWindow: window });
  }, []);

  useEffect(() => {
    void load(filters.window);
  }, [filters.window, load]);

  const rows = useMemo(() => (state.status === 'ready' ? state.rows : []), [state]);
  const choices = useMemo(() => bookingChoices(rows), [rows]);
  const matched = useMemo(() => matchingBookings(rows, filters, today), [rows, filters, today]);
  const summary = useMemo(() => bookingSummary(matched), [matched]);
  const groups = useMemo(() => groupByEvent(matched), [matched]);
  const selected = rows.find((row) => row.rowId === selectedId) ?? null;

  function update(next: Partial<BookingFilters>) {
    setFilters((current) => ({ ...current, ...next }));
  }

  return (
    <>
      <PageHeader
        title="Bookings"
        sub="Every rep's tour bookings from the master manifest. The manifest refreshes about every 10 minutes."
        actions={
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => void load(filters.window)}>
            Refresh
          </button>
        }
      />
      <Card>
        <form className="form-grid" onSubmit={(event) => event.preventDefault()}>
          <Field label="Search">
            <input
              aria-label="Search bookings"
              type="search"
              value={filters.query}
              placeholder="Booking ID, client, phone, resort, caller"
              onChange={(event) => update({ query: event.target.value })}
            />
          </Field>
          <Field label="Dates">
            <select
              aria-label="Dates"
              value={filters.window}
              onChange={(event) => update({ window: event.target.value as BookingWindow, event: 'all' })}
            >
              {BOOKING_WINDOWS.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Rep">
            <select aria-label="Rep" value={filters.rep} onChange={(event) => update({ rep: event.target.value })}>
              <option value="all">All reps</option>
              {choices.reps.map((rep) => (
                <option key={rep} value={rep}>{rep}</option>
              ))}
            </select>
          </Field>
          <Field label="Event">
            <select aria-label="Event" value={filters.event} onChange={(event) => update({ event: event.target.value })}>
              <option value="all">All events</option>
              {choices.events.map((item) => (
                <option key={item.key} value={item.key}>{item.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select
              aria-label="Status"
              value={filters.status}
              onChange={(event) => update({ status: event.target.value as BookingStatus })}
            >
              {BOOKING_STATUSES.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </Field>
        </form>
      </Card>

      {state.status === 'loading' ? <Spinner /> : null}
      {state.status === 'error' ? <p className="form-error" role="alert">{state.message}</p> : null}

      {state.status === 'ready' ? (
        <>
          <div className="stat-row">
            <div className="stat"><strong>{summary.total}</strong> bookings</div>
            <div className="stat"><strong>{summary.events}</strong> events</div>
            <div className="stat"><strong>{summary.confirmed}</strong> confirmed</div>
            <div className="stat"><strong>{summary.unconfirmed}</strong> not confirmed</div>
            <div className="stat"><strong>{summary.cancelled}</strong> cancelled</div>
            <div className="stat"><strong>{summary.showed}</strong> showed</div>
            {summary.latestSync ? (
              <div className="stat">Updated {new Date(summary.latestSync).toLocaleString()}</div>
            ) : null}
          </div>

          {groups.length === 0 ? (
            <Card><Empty>No bookings match these filters.</Empty></Card>
          ) : (
            groups.map((group) => (
              <Card
                key={group.key}
                title={`${group.first.eventName} · ${group.first.manifest || group.first.rep}`}
                sub={[eventDates(group.first), group.first.city, group.first.venue, `${group.rows.length} bookings`]
                  .filter((part) => part !== '')
                  .join(' · ')}
              >
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Booking</th>
                        <th>Session</th>
                        <th>Client</th>
                        <th>Cell</th>
                        <th>Resort</th>
                        <th>Team</th>
                        <th>Status</th>
                        <th>Salesman</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row) => {
                        const status = bookingStatus(row);
                        return (
                          <tr key={row.rowId}>
                            <td>
                              <button className="link" type="button" onClick={() => setSelectedId(row.rowId)}>
                                {row.bookingId || 'No ID'}
                              </button>
                            </td>
                            <td>{[row.session, row.appointmentTime].filter((part) => part !== '').join(' · ') || '—'}</td>
                            <td>{clientName(row) || '—'}</td>
                            <td>{row.cell || row.mainPhone || '—'}</td>
                            <td>{row.resortName || '—'}</td>
                            <td>{row.team || '—'}</td>
                            <td>
                              <span className={statusClass(status)}>
                                {status === 'showed' ? row.showCode.toUpperCase() : bookingStatusLabel(status)}
                              </span>
                            </td>
                            <td>{row.salesman || '—'}</td>
                            <td>{row.amount || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            ))
          )}
        </>
      ) : null}

      {selected ? <BookingDetail row={selected} onClose={() => setSelectedId(null)} /> : null}
    </>
  );
}

function BookingDetail({ row, onClose }: { row: BookingRow; onClose: () => void }) {
  const lines: [string, string][] = [
    ['Client', clientName(row)],
    ['Email', row.email],
    ['Main phone', row.mainPhone],
    ['Cell', row.cell],
    ['Rep', row.rep],
    ['Manifest', row.manifest],
    ['Event', `${row.eventName} (${eventDates(row)})`],
    ['City', row.city],
    ['Venue', row.venue],
    ['Session', row.session],
    ['Session date', formatDay(row.sessionDate)],
    ['Time', row.appointmentTime],
    ['Location', row.location],
    ['Resort', row.resortName],
    ['Caller', row.callerName],
    ['Team', row.team],
    ['Booking date', row.bookingDate],
    ['Conf/Cxl', row.confCxl],
    ['Show', row.showCode],
    ['Salesman', row.salesman],
    ['Amount', row.amount],
    ['POP/NQ reason', row.popNqReason],
    ['Notes', row.notes],
  ];
  return (
    <Modal
      title={`${row.bookingId || 'Booking without an ID'} · ${row.eventName}`}
      onClose={onClose}
      footer={<button className="btn btn-ghost" type="button" onClick={onClose}>Close</button>}
    >
      <dl className="details">
        {lines.map(([label, value]) => (
          <span key={label} style={{ display: 'contents' }}>
            <dt>{label}</dt>
            <dd>{value || '—'}</dd>
          </span>
        ))}
      </dl>
      <p className="small">Change bookings in the rep's manifest. This list updates from the master manifest.</p>
    </Modal>
  );
}
