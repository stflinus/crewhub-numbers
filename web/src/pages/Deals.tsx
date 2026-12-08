import { useEffect, useMemo, useState } from 'react';
import { Card, Empty, Field, PageHeader, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { createDealNote, loadAllDeals, loadDealNotes, updateDealStatus } from '../lib/load-deals';
import { allows } from '../lib/permissions';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { clearedDealFilters, dealFilterChoices, matchingDeals, type DealFilterChoice } from '../../../app/src/numbers/lib/filter-deals';
import { paymentConfirmationText, type PaymentConfirmation } from '../../../app/src/numbers/lib/payment-confirmations';
import { dealStatusLabel, type DealRow, type DealStatus } from '../../../app/src/numbers/lib/parse-deals';
import type { DealNote } from '../../../app/src/numbers/lib/parse-deal-notes';
import { isRepName, repDisplayName, repNameKey } from '../../../app/src/numbers/lib/show-report';

const statuses: readonly DealStatus[] = ['pending', 'paid_in_full', 'canceled'];

type DealState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; rows: DealRow[] };

function money(value: string): string {
  return Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function sourceNames(deal: DealRow): string[] {
  return deal.assignees.flatMap((rep) => (rep.sourceName ? [rep.sourceName] : []));
}

function repChoices(rows: readonly DealRow[]): { key: string; label: string }[] {
  const groups = new Map<string, Set<string>>();
  for (const deal of rows) {
    for (const name of sourceNames(deal)) {
      if (!isRepName(name)) {
        continue;
      }
      const key = repNameKey(name);
      const known = groups.get(key) ?? new Set<string>();
      known.add(name.trim());
      groups.set(key, known);
    }
  }
  return [...groups.entries()]
    .map(([key, spellings]) => ({ key, label: repDisplayName([...spellings]) }))
    .sort((left, right) => left.label.localeCompare(right.label) || left.key.localeCompare(right.key));
}

function searchText(deal: DealRow): string {
  return [
    deal.bookingId,
    deal.showName,
    deal.clientGivenName,
    deal.clientFamilyName,
    deal.clientEmail,
    deal.clientCell,
    deal.salePrice,
    dealStatusLabel(deal.confirmedStatus),
    ...sourceNames(deal),
  ]
    .join(' ')
    .toLocaleLowerCase('en-US');
}

function statusClass(status: DealStatus): string {
  if (status === 'paid_in_full') return 'badge badge-green';
  if (status === 'canceled') return 'badge badge-red';
  return 'badge badge-amber';
}

export default function Deals() {
  const { me } = useAuth();
  const dealView = allows(me?.roles ?? [], 'directory.legal_names') ? 'names' : 'ids';
  const [state, setState] = useState<DealState>({ status: 'loading' });
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<DealFilterChoice>({ kind: 'all' });
  const [roadTeamId, setRoadTeamId] = useState<DealFilterChoice>({ kind: 'all' });
  const [repKey, setRepKey] = useState('all');
  const [officeStatus, setOfficeStatus] = useState<'all' | DealStatus>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmations, setConfirmations] = useState<PaymentConfirmation[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadAllDeals(dealView), loadPaymentConfirmations()]).then(([result, payments]) => {
      if (cancelled) return;
      if (result.state === 'error') {
        setState({
          status: 'error',
          message:
            result.kind === 'network'
              ? 'Could not load deals. Check your connection and try again.'
              : 'The deal list could not be shown.',
        });
        return;
      }
      setState({ status: 'ready', rows: result.rows });
      setConfirmations(payments.state === 'ready' ? payments.rows : []);
    });
    return () => {
      cancelled = true;
    };
  }, [dealView]);

  const rows = state.status === 'ready' ? state.rows : [];
  const choices = useMemo(() => dealFilterChoices(rows), [rows]);
  const reps = useMemo(() => repChoices(rows), [rows]);
  const matched = useMemo(() => {
    const narrowed = matchingDeals(rows, { ...clearedDealFilters, show, roadTeamId });
    const needle = query.trim().toLocaleLowerCase('en-US');
    return narrowed.filter((deal) => {
      if (officeStatus !== 'all' && deal.confirmedStatus !== officeStatus) return false;
      if (repKey !== 'all' && !sourceNames(deal).some((name) => isRepName(name) && repNameKey(name) === repKey)) {
        return false;
      }
      return needle === '' || searchText(deal).includes(needle);
    });
  }, [rows, show, roadTeamId, officeStatus, repKey, query]);
  const selected = rows.find((deal) => deal.dealId === selectedId) ?? null;

  function replaceDeal(dealId: string, status: DealStatus) {
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', rows: current.rows.map((deal) => (deal.dealId === dealId ? { ...deal, confirmedStatus: status } : deal)) }
        : current,
    );
    void loadPaymentConfirmations().then((payments) => {
      if (payments.state === 'ready') {
        setConfirmations(payments.rows);
      }
    });
  }

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error') {
    return (
      <>
        <PageHeader title="Deals" sub="Written deals from the imported manifest." />
        <p className="form-error" role="alert">{state.message}</p>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Deals"
        sub="Written deals from the imported manifest. Office status is separate from the sale price."
      />
      <Card>
        <form className="form-grid" onSubmit={(event) => event.preventDefault()}>
          <Field label="Search">
            <input
              aria-label="Search deals"
              type="search"
              value={query}
              placeholder="Booking, client, or rep"
              onChange={(event) => setQuery(event.target.value)}
            />
          </Field>
          <Field label="Show">
            <select
              aria-label="Show"
              value={show.kind === 'value' ? show.value : 'all'}
              onChange={(event) => setShow(event.target.value === 'all' ? { kind: 'all' } : { kind: 'value', value: event.target.value })}
            >
              <option value="all">All shows</option>
              {choices.shows.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
          <Field label="Rep" hint="Capitalization variants are one rep. Notes stay out of this list.">
            <select aria-label="Rep" value={repKey} onChange={(event) => setRepKey(event.target.value)}>
              <option value="all">All reps</option>
              {reps.map((rep) => (
                <option key={rep.key} value={rep.key}>{rep.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Office status">
            <select
              aria-label="Office status filter"
              value={officeStatus}
              onChange={(event) => setOfficeStatus(event.target.value === 'all' ? 'all' : event.target.value as DealStatus)}
            >
              <option value="all">All statuses</option>
              {statuses.map((status) => (
                <option key={status} value={status}>{dealStatusLabel(status)}</option>
              ))}
            </select>
          </Field>
          <Field label="Road team">
            <select
              aria-label="Road team"
              value={roadTeamId.kind === 'value' ? roadTeamId.value : roadTeamId.kind}
              onChange={(event) => {
                const next = event.target.value;
                setRoadTeamId(next === 'all' || next === 'blank' ? { kind: next } : { kind: 'value', value: next });
              }}
            >
              <option value="all">All road teams</option>
              {choices.blankRoadTeam ? <option value="blank">No road team</option> : null}
              {choices.roadTeams.map((team) => (
                <option key={team.teamId} value={team.teamId}>{team.teamName}</option>
              ))}
            </select>
          </Field>
        </form>
        <p className="small">{matched.length} of {rows.length} written deals. Rep names can be unmatched to an employee.</p>
      </Card>

      <Card>
        {matched.length === 0 ? (
          <Empty>No deals match this search.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Booking</th>
                  <th>Show</th>
                  <th>Client</th>
                  <th>Source reps</th>
                  <th>Sale price</th>
                  <th>Office status</th>
                </tr>
              </thead>
              <tbody>
                {matched.map((deal) => {
                  const client = [deal.clientGivenName, deal.clientFamilyName].filter((part) => part !== '').join(' ');
                  return (
                    <tr key={deal.dealId}>
                      <td>
                        <button className="link" type="button" onClick={() => setSelectedId(deal.dealId)}>
                          {deal.bookingId}
                        </button>
                      </td>
                      <td>{deal.showName}</td>
                      <td>{client || '—'}</td>
                      <td>{sourceNames(deal).join(', ') || '—'}</td>
                      <td>{money(deal.salePrice)}</td>
                      <td><span className={statusClass(deal.confirmedStatus)}>{dealStatusLabel(deal.confirmedStatus)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected ? (
        <DealDetail
          deal={selected}
          dealView={dealView}
          onClose={() => setSelectedId(null)}
          confirmation={confirmations.find((row) => row.dealId === selected.dealId)}
          onStatus={(status) => replaceDeal(selected.dealId, status)}
        />
      ) : null}
    </>
  );
}

function DealDetail({
  deal,
  dealView,
  confirmation,
  onClose,
  onStatus,
}: {
  deal: DealRow;
  dealView: 'ids' | 'names';
  confirmation?: PaymentConfirmation;
  onClose: () => void;
  onStatus: (status: DealStatus) => void;
}) {
  const [notes, setNotes] = useState<DealNote[] | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [savingStatus, setSavingStatus] = useState(false);
  const client = [deal.clientGivenName, deal.clientFamilyName].filter((part) => part !== '').join(' ');

  useEffect(() => {
    let cancelled = false;
    setNotes(null);
    setNoteError(null);
    setStatusMessage(null);
    void loadDealNotes(deal.dealId, dealView).then((result) => {
      if (cancelled) return;
      if (result.state === 'error') {
        setNoteError(result.kind === 'network' ? 'Could not load notes. Check your connection and try again.' : 'The notes could not be shown.');
        return;
      }
      setNotes(result.rows);
    });
    return () => {
      cancelled = true;
    };
  }, [deal.dealId, dealView]);

  async function saveStatus(next: DealStatus) {
    if (next === deal.confirmedStatus || savingStatus) return;
    setSavingStatus(true);
    setStatusMessage(null);
    const result = await updateDealStatus(deal.dealId, next);
    setSavingStatus(false);
    if (result.state === 'error') {
      setStatusMessage(result.kind === 'network' ? 'Could not update the deal status. Check your connection and try again.' : 'The deal status could not be saved.');
      return;
    }
    onStatus(result.status);
    setStatusMessage(`Saved ${dealStatusLabel(result.status)}.`);
  }

  async function saveNote() {
    const text = draft.trim();
    if (text === '' || savingNote) return;
    setSavingNote(true);
    setNoteError(null);
    const result = await createDealNote(deal.dealId, text);
    setSavingNote(false);
    if (result.state === 'error') {
      setNoteError(result.kind === 'network' ? 'Could not save the note. Check your connection and try again.' : 'The note could not be saved.');
      return;
    }
    setNotes(result.rows);
    setDraft('');
  }

  return (
    <Card
      title={deal.bookingId}
      sub={deal.showName}
      actions={<button className="btn btn-ghost btn-sm" type="button" onClick={onClose}>Close</button>}
    >
      <dl className="details">
        <dt>Client</dt><dd>{client || '—'}</dd>
        <dt>Email</dt><dd>{deal.clientEmail || '—'}</dd>
        <dt>Cell</dt><dd>{deal.clientCell || '—'}</dd>
        <dt>Location</dt><dd>{deal.location || '—'}</dd>
        <dt>Appointment time</dt><dd>{deal.appointmentTime || '—'}</dd>
        <dt>Resort</dt><dd>{deal.resortName || '—'}</dd>
        <dt>Caller</dt><dd>{deal.callerName || '—'}</dd>
        <dt>Booking date</dt><dd>{deal.bookingDate || '—'}</dd>
        <dt>Source notes</dt><dd>{deal.sourceNotes || '—'}</dd>
        <dt>Category</dt><dd>{deal.showCode}</dd>
        <dt>Sale price</dt><dd>{money(deal.salePrice)}</dd>
        <dt>Appointment</dt><dd>{deal.appointmentConfCxl || '—'}</dd>
        <dt>Call-center team</dt><dd>{deal.callCenterTeam || '—'}</dd>
        <dt>Road team</dt><dd>{deal.roadTeams || 'No confirmed road team'}</dd>
        <dt>Source reps</dt>
        <dd>
          {deal.assignees.length === 0
            ? '—'
            : deal.assignees.map((rep) => (
                <span key={`${rep.sourceName ?? ''}:${rep.employeeId}`}>
                  {rep.sourceName ?? '—'}
                  {rep.employeeId === '' ? ' (unmatched)' : ` (${rep.employeeId})`}
                  <br />
                </span>
              ))}
        </dd>
      </dl>

      <Field label="Office status">
        <select
          aria-label="Office status"
          disabled={savingStatus}
          value={deal.confirmedStatus}
          onChange={(event) => void saveStatus(event.target.value as DealStatus)}
        >
          {statuses.map((status) => (
            <option key={status} value={status}>{dealStatusLabel(status)}</option>
          ))}
        </select>
      </Field>
      {statusMessage ? <p className="small">{statusMessage}</p> : null}
      {paymentConfirmationText(deal.confirmedStatus, confirmation) ? (
        <p className="small">{paymentConfirmationText(deal.confirmedStatus, confirmation)}</p>
      ) : null}

      <h3>Notes</h3>
      {noteError ? <p className="form-error" role="alert">{noteError}</p> : null}
      {notes === null && !noteError ? <Spinner /> : null}
      {notes && notes.length === 0 ? <p className="small">No office notes.</p> : null}
      {notes && notes.length > 0 ? (
        <ul className="plain">
          {notes.map((note) => (
            <li key={note.noteId}>
              <strong>{note.authorName ?? note.authorEmployeeId}.</strong>{' '}
              {new Date(note.createdAt).toLocaleString()}. {note.noteText}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          void saveNote();
        }}
      >
        <Field label="Add a note">
          <textarea aria-label="Deal note" rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} />
        </Field>
        <button className="btn" type="submit" disabled={savingNote || draft.trim() === ''}>
          {savingNote ? 'Saving…' : 'Add note'}
        </button>
      </form>
    </Card>
  );
}
