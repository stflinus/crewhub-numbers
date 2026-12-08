import { useEffect, useMemo, useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Spinner } from '../components/ui';
import { hasRole, useAuth } from '../lib/auth';
import {
  finalApproveDealCorrection,
  firstApproveDealCorrection,
  loadDealTourReasonOptions,
  saveDealOfficeCorrection,
} from '../lib/load-deal-corrections';
import { loadEmployeeDirectory } from '../lib/load-employee-directory';
import { createDealNote, loadAllDeals, loadDealNotes, updateDealStatus } from '../lib/load-deals';
import { allows } from '../lib/permissions';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { clearedDealFilters, dealFilterChoices, matchingDeals, type DealFilterChoice } from '../../../app/src/numbers/lib/filter-deals';
import {
  correctionApprovalLabel,
  equalSaleShares,
  formatUsdCents,
  isTourShowCode,
  salePriceInputCents,
  splitPercentLabel,
  TOUR_SHOW_CODES,
  validateDealCorrectionDraft,
  type DealCorrectionDraft,
} from '../../../app/src/numbers/lib/deal-corrections';
import {
  addRep,
  draftDiffersFromDeal,
  draftFromDeal,
  formatSalePriceInput,
  MAX_CORRECTION_REPS,
  directoryLabel,
  reasonChoices,
  removeRep,
  repLabel,
  replaceRep,
} from '../../../app/src/numbers/lib/deal-correction-form';
import { paymentConfirmationText, type PaymentConfirmation } from '../../../app/src/numbers/lib/payment-confirmations';
import { filterDirectoryRows, type DirectoryRow } from '../../../app/src/numbers/lib/parse-employee-directory';
import { dealStatusLabel, type DealRow, type DealStatus } from '../../../app/src/numbers/lib/parse-deals';
import type { DealNote } from '../../../app/src/numbers/lib/parse-deal-notes';
import { isRepName, repDisplayName, repNameKey } from '../../../app/src/numbers/lib/show-report';

const statuses: readonly DealStatus[] = ['paid_in_full', 'canceled'];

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
  return 'badge badge-red';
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

  function reloadDeals() {
    void loadAllDeals(dealView).then((result) => {
      if (result.state === 'ready') setState({ status: 'ready', rows: result.rows });
    });
  }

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
          onCorrectionChanged={reloadDeals}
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
  onCorrectionChanged,
}: {
  deal: DealRow;
  dealView: 'ids' | 'names';
  confirmation?: PaymentConfirmation;
  onClose: () => void;
  onStatus: (status: DealStatus) => void;
  onCorrectionChanged: () => void;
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
    <Modal
      title={deal.bookingId}
      onClose={onClose}
      wide
      footer={<button className="btn btn-ghost" type="button" onClick={onClose}>Close</button>}
    >
      <p className="muted small">{deal.showName}</p>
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

      <OfficeCorrection deal={deal} dealView={dealView} onChanged={onCorrectionChanged} />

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
    </Modal>
  );
}

function failureText(kind: 'network' | 'unavailable', message: string): string {
  return kind === 'network' ? 'Could not reach the server. Check your connection and try again.' : message;
}

function OfficeCorrection({
  deal,
  dealView,
  onChanged,
}: {
  deal: DealRow;
  dealView: 'ids' | 'names';
  onChanged: () => void;
}) {
  const { me } = useAuth();
  const isFinalApprover = hasRole(me, 'final_approver');
  const [draft, setDraft] = useState<DealCorrectionDraft>(() => draftFromDeal(deal));
  const [reasons, setReasons] = useState<string[]>([]);
  const [reasonsError, setReasonsError] = useState(false);
  const [directory, setDirectory] = useState<DirectoryRow[]>([]);
  const [directoryError, setDirectoryError] = useState(false);
  const [repQuery, setRepQuery] = useState('');
  const [replacing, setReplacing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const dealKey = [
    deal.dealId,
    deal.showCode,
    deal.popNqReason ?? '',
    deal.salePrice,
    deal.assignees.map((rep) => rep.employeeId).join(','),
    deal.correctionStatus ?? '',
  ].join('|');
  const [syncedKey, setSyncedKey] = useState(dealKey);

  if (syncedKey !== dealKey) {
    setSyncedKey(dealKey);
    setDraft(draftFromDeal(deal));
    setReplacing(null);
    setRepQuery('');
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadDealTourReasonOptions(), loadEmployeeDirectory(dealView)]).then(([options, people]) => {
      if (cancelled) return;
      if (options.state === 'ready') setReasons(options.reasons);
      setReasonsError(options.state === 'error');
      if (people.state === 'ready') setDirectory(people.rows);
      setDirectoryError(people.state === 'error');
    });
    return () => {
      cancelled = true;
    };
  }, [dealView]);

  const manifestSale = salePriceInputCents(deal.manifestSalePrice ?? deal.salePrice);
  const adjustedCents = salePriceInputCents(draft.salePrice);
  const repCount = draft.representativeIds.length;
  const shares = adjustedCents !== null && repCount >= 1 && repCount <= MAX_CORRECTION_REPS ? equalSaleShares(adjustedCents, repCount) : [];
  const choices = reasonChoices(reasons, draft.popNqReason);
  const validation = validateDealCorrectionDraft(draft);
  const changed = draftDiffersFromDeal(draft, deal);
  const matches = filterDirectoryRows(directory, repQuery, dealView)
    .filter((row) => replacing !== null || !draft.representativeIds.includes(row.employeeId))
    .slice(0, 8);
  const unmatched = deal.assignees.filter((rep) => rep.employeeId === '').length;

  function update(next: Partial<DealCorrectionDraft>) {
    setDraft((current) => ({ ...current, ...next }));
    setMessage(null);
    setErrorText(null);
  }

  function pickRep(employeeId: string) {
    if (replacing !== null) {
      update({ representativeIds: replaceRep(draft.representativeIds, replacing, employeeId) });
      setReplacing(null);
    } else {
      update({ representativeIds: addRep(draft.representativeIds, employeeId) });
    }
    setRepQuery('');
  }

  function cancel() {
    setDraft(draftFromDeal(deal));
    setReplacing(null);
    setRepQuery('');
    setMessage(null);
    setErrorText(null);
  }

  async function save() {
    if (busy || validation !== null) return;
    setBusy(true);
    setMessage(null);
    setErrorText(null);
    const result = await saveDealOfficeCorrection(deal.dealId, draft);
    setBusy(false);
    if (result.state === 'error') {
      setErrorText(failureText(result.kind, result.message));
      return;
    }
    setMessage('Saved. Waiting for approval.');
    onChanged();
  }

  async function approve(kind: 'first' | 'final') {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setErrorText(null);
    const result = kind === 'first' ? await firstApproveDealCorrection(deal.dealId) : await finalApproveDealCorrection(deal.dealId);
    setBusy(false);
    if (result.state === 'error') {
      setErrorText(failureText(result.kind, result.message));
      return;
    }
    setMessage(kind === 'first' ? 'First approval saved.' : 'Final approval saved.');
    onChanged();
  }

  return (
    <section aria-label="Office correction">
      <h3>Office correction</h3>
      <p className="small">{correctionApprovalLabel(deal.correctionStatus)}</p>
      {deal.correctionChangeReason ? <p className="small">Last change reason: {deal.correctionChangeReason}</p> : null}
      {reasonsError ? <p className="form-error" role="alert">Reason choices could not be loaded.</p> : null}
      {directoryError ? <p className="form-error" role="alert">The employee list could not be loaded.</p> : null}
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label="Tour classification">
          <select
            aria-label="Tour classification"
            value={draft.showCode}
            onChange={(event) => isTourShowCode(event.target.value) && update({ showCode: event.target.value })}
          >
            {TOUR_SHOW_CODES.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
        </Field>
        <Field label="Associated reason">
          <select
            aria-label="Associated reason"
            value={draft.popNqReason}
            onChange={(event) => update({ popNqReason: event.target.value })}
          >
            {choices.map((reason) => (
              <option key={reason === '' ? 'blank' : reason} value={reason}>{reason === '' ? 'No reason' : reason}</option>
            ))}
          </select>
        </Field>
        <Field label="Sale price" hint="Dollars and cents, greater than zero.">
          <input
            aria-label="Sale price"
            inputMode="decimal"
            value={draft.salePrice}
            onChange={(event) => update({ salePrice: event.target.value })}
            onBlur={() => update({ salePrice: formatSalePriceInput(draft.salePrice) })}
          />
        </Field>
        <p className="small">
          Original manifest sale: {manifestSale === null ? '—' : formatUsdCents(manifestSale)}.{' '}
          Adjusted sale: {adjustedCents === null ? '—' : formatUsdCents(adjustedCents)}.
        </p>

        <div>
          <strong>Sales representatives ({draft.representativeIds.length} of {MAX_CORRECTION_REPS})</strong>
          {unmatched > 0 ? (
            <p className="small">{unmatched} source rep{unmatched === 1 ? ' is' : 's are'} not matched to an employee and will be dropped on save unless replaced.</p>
          ) : null}
          {draft.representativeIds.length === 0 ? <p className="small">No representative assigned.</p> : null}
          <ul className="plain">
            {draft.representativeIds.map((employeeId, index) => {
              const share = shares[index];
              return (
                <li key={employeeId}>
                  {repLabel(employeeId, directory, dealView)}
                  {share === undefined ? '' : ` — ${splitPercentLabel(draft.representativeIds.length)} (${formatUsdCents(share)})`}
                  {' '}
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => setReplacing(employeeId)}>Replace</button>{' '}
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => update({ representativeIds: removeRep(draft.representativeIds, employeeId) })}
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
          {replacing !== null ? (
            <p className="small">
              Choose a replacement for {repLabel(replacing, directory, dealView)}.{' '}
              <button className="link" type="button" onClick={() => setReplacing(null)}>Cancel replace</button>
            </p>
          ) : null}
          {replacing !== null || draft.representativeIds.length < MAX_CORRECTION_REPS ? (
            <>
              <Field label={replacing !== null ? 'Find replacement' : 'Add representative'}>
                <input
                  aria-label="Search employees"
                  type="search"
                  value={repQuery}
                  placeholder={dealView === 'names' ? 'Employee id or name' : 'Employee id'}
                  onChange={(event) => setRepQuery(event.target.value)}
                />
              </Field>
              {repQuery.trim() !== '' && matches.length === 0 ? <p className="small">No employees match.</p> : null}
              <ul className="plain">
                {(repQuery.trim() === '' ? [] : matches).map((row) => (
                  <li key={row.employeeId}>
                    <button className="link" type="button" onClick={() => pickRep(row.employeeId)}>
                      {directoryLabel(row, dealView)}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="small">Four representatives is the limit. Remove one to add another.</p>
          )}
        </div>

        <Field label="Change reason" hint="Required. Why is this deal being changed?">
          <textarea
            aria-label="Change reason"
            rows={2}
            maxLength={500}
            value={draft.changeReason}
            onChange={(event) => update({ changeReason: event.target.value })}
          />
        </Field>
        {validation !== null && changed ? <p className="small">{validation}</p> : null}
        {errorText ? <p className="form-error" role="alert">{errorText}</p> : null}
        {message ? <p className="small">{message}</p> : null}
        <div>
          <button className="btn" type="submit" disabled={busy || !changed || validation !== null}>
            {busy ? 'Saving…' : 'Save correction'}
          </button>{' '}
          <button className="btn btn-ghost" type="button" disabled={busy} onClick={cancel}>Cancel</button>
        </div>
      </form>
      {deal.correctionStatus === 'pending_reapproval' ? (
        <button className="btn" type="button" disabled={busy} onClick={() => void approve('first')}>First approve</button>
      ) : null}
      {deal.correctionStatus === 'first_approved' && isFinalApprover ? (
        <button className="btn" type="button" disabled={busy} onClick={() => void approve('final')}>Final approve</button>
      ) : null}
    </section>
  );
}
