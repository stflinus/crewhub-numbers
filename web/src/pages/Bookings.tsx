import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DateRangeFilterBar } from '../components/DateRangeFilter';
import { Card, Empty, Field, Modal, PageHeader, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { loadBookings } from '../lib/load-bookings';
import {
  clearedDateRange,
  dateRangeIsActive,
  type DateRangeFilter,
} from '../../../app/src/numbers/lib/date-range';
import {
  claimManifestBooking,
  convertTourToWrittenDeal,
  loadManagedBookings,
  saveManualBooking,
} from '../lib/load-booking-management';
import { loadEmployeeDirectory } from '../lib/load-employee-directory';
import { updateDealStatus } from '../lib/load-deals';
import { allows } from '../lib/permissions';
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
  type BookingStatus,
  type BookingWindow,
} from '../../../app/src/numbers/lib/bookings';
import {
  draftFromManagedBooking,
  emptyConvertDraft,
  emptyManualBookingDraft,
  mergeBookingRows,
  seminarChoicesFromBookings,
  validateConvertToDealDraft,
  validateManualBookingDraft,
  type ConvertToDealDraft,
  type ManagedBookingRow,
  type ManualBookingDraft,
} from '../../../app/src/numbers/lib/booking-management';
import { TOUR_SHOW_CODES } from '../../../app/src/numbers/lib/deal-corrections';
import { dealStatusLabel, type DealStatus } from '../../../app/src/numbers/lib/parse-deals';
import type { DirectoryRow } from '../../../app/src/numbers/lib/parse-employee-directory';
import { addRep, directoryLabel, MAX_CORRECTION_REPS, removeRep, replaceRep } from '../../../app/src/numbers/lib/deal-correction-form';

type BookingState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; rows: ManagedBookingRow[]; loadedWindow: BookingWindow };

function statusClass(status: Exclude<BookingStatus, 'all'>): string {
  if (status === 'showed') return 'badge badge-blue';
  if (status === 'confirmed') return 'badge badge-green';
  if (status === 'cancelled') return 'badge badge-red';
  return 'badge badge-amber';
}

export default function Bookings() {
  const { me } = useAuth();
  const roles = me?.roles ?? [];
  const canEdit = allows(roles, 'deals.change');
  const [filters, setFilters] = useState<BookingFilters>(clearedBookingFilters);
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [state, setState] = useState<BookingState>({ status: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [directory, setDirectory] = useState<DirectoryRow[]>([]);
  const today = centralToday();

  const load = useCallback(async (window: BookingWindow, range: DateRangeFilter) => {
    setState({ status: 'loading' });
    const since = dateRangeIsActive(range)
      ? (range.start ?? null)
      : windowStart(window, centralToday());
    const [sheet, managed] = await Promise.all([loadBookings(since), loadManagedBookings(since)]);
    if (sheet.state === 'error' && managed.state === 'error') {
      setState({
        status: 'error',
        message:
          sheet.kind === 'network' || managed.kind === 'network'
            ? 'Could not load bookings. Check your connection and try again.'
            : 'The bookings could not be shown.',
      });
      return;
    }
    const sheetRows = sheet.state === 'ready' ? sheet.rows : [];
    const managedRows = managed.state === 'ready' ? managed.rows : [];
    setState({
      status: 'ready',
      rows: mergeBookingRows(sheetRows, managedRows),
      loadedWindow: window,
    });
  }, []);

  useEffect(() => {
    void load(filters.window, dateRange);
  }, [filters.window, dateRange, load]);

  useEffect(() => {
    if (!canEdit) return;
    void loadEmployeeDirectory('ids').then((result) => {
      if (result.state === 'ready') setDirectory(result.rows);
    });
  }, [canEdit]);

  const rows = useMemo(() => (state.status === 'ready' ? state.rows : []), [state]);
  const choices = useMemo(() => bookingChoices(rows), [rows]);
  const seminars = useMemo(() => seminarChoicesFromBookings(rows), [rows]);
  const matched = useMemo(
    () => matchingBookings(rows, { ...filters, dateRange }, today),
    [rows, filters, dateRange, today],
  );
  const summary = useMemo(() => bookingSummary(matched), [matched]);
  const groups = useMemo(() => groupByEvent(matched), [matched]);
  const selected = rows.find((row) => row.rowId === selectedId) ?? null;

  function update(next: Partial<BookingFilters>) {
    setFilters((current) => ({ ...current, ...next }));
  }

  async function refresh() {
    await load(filters.window, dateRange);
  }

  return (
    <>
      <PageHeader
        title="Bookings"
        sub="Appointments and tours on the shared deals model. Written deals stay Canceled until Paid in Full."
        actions={
          <div className="actions">
            {canEdit ? (
              <button className="btn btn-sm" type="button" onClick={() => { setCreating(true); setError(null); setMessage(null); }}>
                New booking
              </button>
            ) : null}
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => void refresh()}>
              Refresh
            </button>
          </div>
        }
      />
      {message ? <p className="muted" role="status">{message}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <DateRangeFilterBar
        value={dateRange}
        onChange={(next) => {
          setDateRange(next);
          if (dateRangeIsActive(next)) update({ window: 'all', event: 'all' });
        }}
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
          <Field label="Preset">
            <select
              aria-label="Date preset"
              value={filters.window}
              disabled={dateRangeIsActive(dateRange)}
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
                        <th>Status</th>
                        <th>Deal</th>
                        <th>Salesman</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row) => {
                        const managed = row as ManagedBookingRow;
                        const status = bookingStatus(managed);
                        return (
                          <tr key={managed.rowId}>
                            <td>
                              <button className="link" type="button" onClick={() => setSelectedId(managed.rowId)}>
                                {managed.bookingId || 'No ID'}
                                {managed.manualRecord ? ' · manual' : ''}
                              </button>
                            </td>
                            <td>{[managed.session, managed.appointmentTime].filter((part) => part !== '').join(' · ') || '—'}</td>
                            <td>{clientName(managed) || '—'}</td>
                            <td>{managed.cell || managed.mainPhone || '—'}</td>
                            <td>
                              <span className={statusClass(status)}>
                                {status === 'showed' ? managed.showCode.toUpperCase() : bookingStatusLabel(status)}
                              </span>
                            </td>
                            <td>
                              {managed.dealStatus
                                ? dealStatusLabel(managed.dealStatus)
                                : managed.tourId
                                  ? 'Tour only'
                                  : 'Sheet'}
                            </td>
                            <td>{managed.salesman || '—'}</td>
                            <td>{managed.amount || '—'}</td>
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

      {selected ? (
        <BookingDetail
          row={selected}
          canEdit={canEdit}
          directory={directory}
          seminars={seminars}
          onClose={() => setSelectedId(null)}
          onMessage={(next) => { setMessage(next); setError(null); }}
          onError={(next) => { setError(next); setMessage(null); }}
          onChanged={async () => { await refresh(); }}
        />
      ) : null}

      {creating ? (
        <BookingEditor
          title="New booking"
          draft={emptyManualBookingDraft()}
          seminars={seminars}
          directory={directory}
          onClose={() => setCreating(false)}
          onSave={async (draft) => {
            const invalid = validateManualBookingDraft(draft);
            if (invalid) {
              setError(invalid);
              return;
            }
            const result = await saveManualBooking(draft);
            if (result.state !== 'ready') {
              setError(result.message);
              return;
            }
            setCreating(false);
            setMessage(
              draft.showCode
                ? 'Attended tour saved without a written contract. Manual records stay preserved across Monday sync.'
                : 'Booking saved. Manual records stay preserved across Monday sync.',
            );
            await refresh();
          }}
        />
      ) : null}
    </>
  );
}

function BookingDetail({
  row,
  canEdit,
  directory,
  seminars,
  onClose,
  onMessage,
  onError,
  onChanged,
}: {
  row: ManagedBookingRow;
  canEdit: boolean;
  directory: readonly DirectoryRow[];
  seminars: ReturnType<typeof seminarChoicesFromBookings>;
  onClose: () => void;
  onMessage: (message: string) => void;
  onError: (message: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [busy, setBusy] = useState(false);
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
    ['Managed tour', row.tourId ? (row.manualRecord ? 'Yes · manual' : 'Yes') : 'No'],
    ['Written deal', row.dealId ? dealStatusLabel(row.dealStatus ?? 'canceled') : 'None'],
  ];

  async function onClaim() {
    setBusy(true);
    const result = await claimManifestBooking(row.rowId);
    setBusy(false);
    if (result.state !== 'ready') {
      onError(result.message);
      return;
    }
    onMessage('Booking claimed for management. Sync will preserve it.');
    await onChanged();
  }

  async function onStatus(next: DealStatus) {
    if (!row.dealId) return;
    setBusy(true);
    const result = await updateDealStatus(row.dealId, next);
    setBusy(false);
    if (result.state !== 'ready') {
      onError(result.kind === 'network'
        ? 'Could not update deal status. Check your connection.'
        : 'Deal status could not be updated.');
      return;
    }
    onMessage(`Deal set to ${dealStatusLabel(next)}.`);
    await onChanged();
  }

  return (
    <>
      <Modal
        title={`${row.bookingId || 'Booking without an ID'} · ${row.eventName}`}
        onClose={onClose}
        footer={(
          <div className="actions">
            {canEdit && !row.tourId ? (
              <button className="btn btn-sm" type="button" disabled={busy} onClick={() => void onClaim()}>
                Manage booking
              </button>
            ) : null}
            {canEdit && row.tourId && !row.dealId ? (
              <>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => setEditing(true)}>Edit</button>
                <button className="btn btn-sm" type="button" onClick={() => setConverting(true)}>Convert to written deal</button>
              </>
            ) : null}
            {canEdit && row.dealId ? (
              <>
                <Link className="btn btn-ghost btn-sm" to="/deals">Open in Deals</Link>
                {row.dealStatus !== 'paid_in_full' ? (
                  <button className="btn btn-sm" type="button" disabled={busy} onClick={() => void onStatus('paid_in_full')}>
                    Mark Paid in Full
                  </button>
                ) : (
                  <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void onStatus('canceled')}>
                    Mark Canceled
                  </button>
                )}
              </>
            ) : null}
            <button className="btn btn-ghost" type="button" onClick={onClose}>Close</button>
          </div>
        )}
      >
        <dl className="details">
          {lines.map(([label, value]) => (
            <span key={label} style={{ display: 'contents' }}>
              <dt>{label}</dt>
              <dd>{value || '—'}</dd>
            </span>
          ))}
        </dl>
        {row.dealId ? (
          <p className="muted" style={{ marginTop: 12 }}>
            Sale, reps, and show code use the existing Deals correction and approval workflow.
          </p>
        ) : null}
      </Modal>

      {editing ? (
        <BookingEditor
          title="Edit booking"
          draft={draftFromManagedBooking(row)}
          seminars={seminars}
          directory={directory}
          onClose={() => setEditing(false)}
          onSave={async (draft) => {
            const invalid = validateManualBookingDraft(draft);
            if (invalid) {
              onError(invalid);
              return;
            }
            const result = await saveManualBooking(draft);
            if (result.state !== 'ready') {
              onError(result.message);
              return;
            }
            setEditing(false);
            onMessage(
              draft.showCode
                ? 'Attended tour updated without a written contract.'
                : 'Booking updated.',
            );
            await onChanged();
          }}
        />
      ) : null}

      {converting && row.tourId ? (
        <ConvertDealEditor
          directory={directory}
          onClose={() => setConverting(false)}
          onSave={async (draft) => {
            const invalid = validateConvertToDealDraft(draft);
            if (invalid) {
              onError(invalid);
              return;
            }
            const result = await convertTourToWrittenDeal(row.tourId!, draft);
            if (result.state !== 'ready') {
              onError(result.message);
              return;
            }
            setConverting(false);
            onMessage('Written deal created as Canceled. Use Deals for corrections, finance, and Paid in Full.');
            await onChanged();
          }}
        />
      ) : null}
    </>
  );
}

function BookingEditor({
  title,
  draft: initial,
  seminars,
  directory,
  onClose,
  onSave,
}: {
  title: string;
  draft: ManualBookingDraft;
  seminars: ReturnType<typeof seminarChoicesFromBookings>;
  directory: readonly DirectoryRow[];
  onClose: () => void;
  onSave: (draft: ManualBookingDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const reps = draft.representativeIds;
  const attended = draft.showCode === 'YES' || draft.showCode === 'POP' || draft.showCode === 'NQ';

  function patch(next: Partial<ManualBookingDraft>) {
    setDraft((current) => ({ ...current, ...next }));
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={(
        <div className="actions">
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onSave(draft).finally(() => setBusy(false));
            }}
          >
            Save
          </button>
          <button className="btn btn-ghost" type="button" onClick={onClose}>Cancel</button>
        </div>
      )}
    >
      <p className="muted">
        Attendance (YES / POP / NQ) needs sales reps but does not create a written contract.
        Convert to a written deal separately when there is a sale.
      </p>
      <form className="form-grid" onSubmit={(event) => event.preventDefault()}>
        <Field label="Seminar">
          <select
            aria-label="Seminar"
            value={draft.sheetId && draft.spreadsheetId ? `${draft.spreadsheetId}:${draft.sheetId}` : ''}
            disabled={!!draft.tourId}
            onChange={(event) => {
              const choice = seminars.find((item) => `${item.spreadsheetId}:${item.sheetId}` === event.target.value);
              if (!choice) return;
              patch({
                spreadsheetId: choice.spreadsheetId,
                sheetId: String(choice.sheetId),
                eventName: choice.eventName,
                showId: choice.showId,
              });
            }}
          >
            <option value="">Select seminar</option>
            {seminars.map((item) => (
              <option key={`${item.spreadsheetId}:${item.sheetId}`} value={`${item.spreadsheetId}:${item.sheetId}`}>
                {item.eventName}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Booking ID">
          <input value={draft.bookingId} onChange={(event) => patch({ bookingId: event.target.value })} />
        </Field>
        <Field label="First name">
          <input value={draft.firstName} onChange={(event) => patch({ firstName: event.target.value })} />
        </Field>
        <Field label="Last name">
          <input value={draft.lastName} onChange={(event) => patch({ lastName: event.target.value })} />
        </Field>
        <Field label="Cell">
          <input value={draft.cell} onChange={(event) => patch({ cell: event.target.value })} />
        </Field>
        <Field label="Email">
          <input value={draft.email} onChange={(event) => patch({ email: event.target.value })} />
        </Field>
        <Field label="Conf / Cxl">
          <input value={draft.confCxl} onChange={(event) => patch({ confCxl: event.target.value })} />
        </Field>
        <Field label="Tour classification">
          <select
            aria-label="Tour classification"
            value={draft.showCode}
            onChange={(event) => {
              const showCode = event.target.value as ManualBookingDraft['showCode'];
              patch({
                showCode,
                representativeIds: showCode === '' ? [] : draft.representativeIds,
              });
            }}
          >
            <option value="">Appointment (not attended)</option>
            {TOUR_SHOW_CODES.map((code) => (
              <option key={code} value={code}>{code} · attended, no contract yet</option>
            ))}
          </select>
        </Field>
        {attended ? (
          <>
            <Field label="POP / NQ reason">
              <input value={draft.popNqReason} onChange={(event) => patch({ popNqReason: event.target.value })} />
            </Field>
            <Field label="Sales representatives">
              <div className="stack">
                {reps.map((repId, index) => (
                  <div key={`attend-rep-${index}`} className="actions" style={{ alignItems: 'center' }}>
                    <select
                      aria-label={`Attended representative ${index + 1}`}
                      value={repId}
                      onChange={(event) => patch({
                        representativeIds: replaceRep(draft.representativeIds, repId, event.target.value),
                      })}
                    >
                      <option value="">Select rep</option>
                      {directory.map((person) => (
                        <option key={person.employeeId} value={person.employeeId}>
                          {directoryLabel(person, 'ids')}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => patch({
                        representativeIds: removeRep(draft.representativeIds, repId),
                      })}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                {reps.length < MAX_CORRECTION_REPS ? (
                  <div className="actions">
                    <select
                      aria-label="Add attended representative"
                      value=""
                      onChange={(event) => {
                        const employeeId = event.target.value;
                        if (!employeeId) return;
                        patch({ representativeIds: addRep(draft.representativeIds, employeeId) });
                      }}
                    >
                      <option value="">Add representative</option>
                      {directory.map((person) => (
                        <option key={person.employeeId} value={person.employeeId}>
                          {directoryLabel(person, 'ids')}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            </Field>
          </>
        ) : null}
        <Field label="Appointment time">
          <input value={draft.appointmentTime} onChange={(event) => patch({ appointmentTime: event.target.value })} />
        </Field>
        <Field label="Resort">
          <input value={draft.resortName} onChange={(event) => patch({ resortName: event.target.value })} />
        </Field>
        <Field label="Team">
          <input value={draft.team} onChange={(event) => patch({ team: event.target.value })} />
        </Field>
        <Field label="Notes">
          <textarea value={draft.notes} onChange={(event) => patch({ notes: event.target.value })} rows={3} />
        </Field>
      </form>
    </Modal>
  );
}

function ConvertDealEditor({
  directory,
  onClose,
  onSave,
}: {
  directory: readonly DirectoryRow[];
  onClose: () => void;
  onSave: (draft: ConvertToDealDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState(emptyConvertDraft);
  const [busy, setBusy] = useState(false);
  const reps = draft.representativeIds;

  return (
    <Modal
      title="Convert to written deal"
      onClose={onClose}
      footer={(
        <div className="actions">
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onSave(draft).finally(() => setBusy(false));
            }}
          >
            Create as Canceled
          </button>
          <button className="btn btn-ghost" type="button" onClick={onClose}>Cancel</button>
        </div>
      )}
    >
      <p className="muted">Uses the same sale, classification, and rep rules as Deals. New deals start Canceled.</p>
      <form className="form-grid" onSubmit={(event) => event.preventDefault()}>
        <Field label="Show code">
          <select
            aria-label="Show code"
            value={draft.showCode}
            onChange={(event) => setDraft((current) => ({ ...current, showCode: event.target.value as ConvertToDealDraft['showCode'] }))}
          >
            {TOUR_SHOW_CODES.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
        </Field>
        <Field label="Sale price">
          <input
            value={draft.salePrice}
            placeholder="0.00"
            onChange={(event) => setDraft((current) => ({ ...current, salePrice: event.target.value }))}
          />
        </Field>
        <Field label="POP / NQ reason">
          <input
            value={draft.popNqReason}
            onChange={(event) => setDraft((current) => ({ ...current, popNqReason: event.target.value }))}
          />
        </Field>
        <Field label="Sales representatives">
          <div className="stack">
            {reps.map((repId, index) => (
              <div key={`rep-${index}`} className="actions" style={{ alignItems: 'center' }}>
                <select
                  aria-label={`Representative ${index + 1}`}
                  value={repId}
                  onChange={(event) => setDraft((current) => ({
                    ...current,
                    representativeIds: replaceRep(current.representativeIds, repId, event.target.value),
                  }))}
                >
                  <option value="">Select rep</option>
                  {directory.map((person) => (
                    <option key={person.employeeId} value={person.employeeId}>
                      {directoryLabel(person, 'ids')}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => setDraft((current) => ({
                    ...current,
                    representativeIds: removeRep(current.representativeIds, repId),
                  }))}
                >
                  Remove
                </button>
              </div>
            ))}
            {reps.length < MAX_CORRECTION_REPS ? (
              <div className="actions">
                <select
                  aria-label="Add representative"
                  value=""
                  onChange={(event) => {
                    const employeeId = event.target.value;
                    if (!employeeId) return;
                    setDraft((current) => ({
                      ...current,
                      representativeIds: addRep(current.representativeIds, employeeId),
                    }));
                  }}
                >
                  <option value="">Add rep</option>
                  {directory.map((person) => (
                    <option key={person.employeeId} value={person.employeeId}>
                      {directoryLabel(person, 'ids')}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        </Field>
      </form>
    </Modal>
  );
}
