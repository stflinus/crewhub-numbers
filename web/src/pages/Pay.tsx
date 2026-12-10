import { subDays } from 'date-fns';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Card, ConfirmButton, Empty, Field, Modal, PageHeader, Spinner } from '../components/ui';
import { PAY_RECENT_DAYS } from '../config';
import { isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDate, formatDateTime, iso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { downloadFile, uploadFile, viewFile } from '../lib/files';
import { supabase } from '../lib/supabase';
import { PayDocument, Person } from '../lib/types';

export default function Pay() {
  const { me } = useAuth();
  const { teamOf, personName, teams } = useData();
  const [docs, setDocs] = useState<PayDocument[] | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  const [q, setQ] = useState('');
  const [upload, setUpload] = useState<'paystub' | 'deals_paid' | null>(null);
  const admin = isAdmin(me);

  const load = useCallback(async () => {
    let query = supabase.from('pay_documents').select('*').order('uploaded_at', { ascending: false });
    if (!showOlder) query = query.gte('uploaded_at', subDays(new Date(), PAY_RECENT_DAYS).toISOString());
    const { data, error } = await query.limit(1000);
    if (error) {
      setDocs([]);
      return void reportError('pay/load', error, 'Pay documents could not be loaded.');
    }
    setDocs(data as PayDocument[]);
  }, [showOlder]);
  useEffect(() => { void load(); }, [load]);

  const logOpen = (doc: PayDocument) => () =>
    void supabase.rpc('log_client_activity', { p_event: 'Pay document opened', p_description: doc.file_name });

  async function remove(doc: PayDocument) {
    const { error } = await supabase.from('pay_documents').delete().eq('id', doc.id);
    if (error) return void reportError('pay/delete', error, 'The document could not be deleted.');
    await supabase.storage.from('pay-docs').remove([doc.storage_path]);
    toast('Deleted');
    await load();
  }

  if (!docs) return <Spinner />;
  const mine = docs.filter((d) => d.kind === 'paystub' && d.person_id === me?.id);
  const deals = docs.filter((d) => d.kind === 'deals_paid');
  const matches = (d: PayDocument) => !q || `${personName(d.person_id)} ${teamOf(d.team_id)?.name ?? ''} ${d.file_name} ${d.title ?? ''}`.toLowerCase().includes(q.toLowerCase());
  const allStubs = docs.filter((d) => d.kind === 'paystub' && matches(d));

  const Row = ({ doc, who }: { doc: PayDocument; who: string }) => (
    <li>
      <div>
        <strong>{who}</strong>
        <div className="small muted">
          {doc.pay_period ? `Pay period ${formatDate(doc.pay_period)} · ` : ''}{doc.title ? `${doc.title} · ` : ''}{doc.file_name} · Uploaded {formatDateTime(doc.uploaded_at)}
        </div>
      </div>
      <div className="actions">
        <button className="btn btn-ghost btn-sm" onClick={() => viewFile('pay-docs', doc.storage_path, doc.file_name, `pay/view_${doc.kind}`, logOpen(doc))}>View</button>
        <button className="btn btn-ghost btn-sm" onClick={() => void downloadFile('pay-docs', doc.storage_path, doc.file_name, `pay/download_${doc.kind}`, logOpen(doc))}>Download</button>
        {admin && <ConfirmButton label="Delete" confirmLabel="Delete" className="btn btn-danger-ghost btn-sm" onConfirm={() => remove(doc)} />}
      </div>
    </li>
  );

  return (
    <>
      <PageHeader title="Pay" sub={showOlder ? 'All paystubs and Deals Paid sheets' : `Paystubs and Deals Paid sheets from the last ${PAY_RECENT_DAYS} days`}
        actions={<>
          <label className="check"><input type="checkbox" checked={showOlder} onChange={(e) => setShowOlder(e.target.checked)} /> Show older</label>
          {admin && <Link className="btn btn-ghost" to="/invoices">Commission invoices</Link>}
          {admin && <button className="btn btn-primary" onClick={() => setUpload('paystub')}>Upload paystubs</button>}
          {admin && <button className="btn btn-ghost" onClick={() => setUpload('deals_paid')}>Upload Deals Paid</button>}
        </>} />

      <div className="stack">
        <Card title="My paystubs">
          {mine.length === 0 ? <Empty>No paystubs available.</Empty> : <ul className="doc-list">{mine.map((d) => <Row key={d.id} doc={d} who={d.pay_period ? formatDate(d.pay_period) : d.file_name} />)}</ul>}
        </Card>

        {(admin || deals.length > 0 || teams.some((t) => t.lead_id === me?.id)) && (
          <Card title="Deals Paid" sub={admin ? 'All teams' : 'For the team you lead'}>
            {deals.filter(matches).length === 0 ? <Empty>No Deals Paid sheets.</Empty>
              : <ul className="doc-list">{deals.filter(matches).map((d) => <Row key={d.id} doc={d} who={teamOf(d.team_id)?.name ?? 'Team'} />)}</ul>}
          </Card>
        )}

        {admin && (
          <Card title={`All paystubs (${allStubs.length})`} actions={<input type="search" placeholder="Search name or file" value={q} onChange={(e) => setQ(e.target.value)} />}>
            {allStubs.length === 0 ? <Empty>No paystubs.</Empty>
              : <ul className="doc-list">{allStubs.map((d) => <Row key={d.id} doc={d} who={personName(d.person_id)} />)}</ul>}
          </Card>
        )}
      </div>

      {upload === 'paystub' && <UploadPaystubs onClose={() => setUpload(null)} onDone={load} />}
      {upload === 'deals_paid' && <UploadDeals onClose={() => setUpload(null)} onDone={load} />}
    </>
  );
}

const norm = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Guess who a file belongs to from its name ("Taylor W.pdf", "zach_paystub.pdf"). */
export function matchPerson(fileName: string, people: Person[]): string {
  const name = norm(fileName);
  const exact = people.filter((p) => norm(p.full_name) === name);
  if (exact.length === 1) return exact[0].id;
  const contains = people.filter((p) => name.includes(norm(p.full_name))).sort((a, b) => b.full_name.length - a.full_name.length);
  if (contains.length >= 1 && (contains.length === 1 || norm(contains[0].full_name).length > norm(contains[1].full_name).length)) return contains[0].id;
  const first = name.split(' ')[0];
  const byFirst = people.filter((p) => norm(p.full_name).split(' ')[0] === first);
  return byFirst.length === 1 ? byFirst[0].id : '';
}

function UploadPaystubs({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const { people } = useData();
  const active = people.filter((p) => p.staff_status === 'active');
  const [period, setPeriod] = useState(iso(new Date()));
  const [rows, setRows] = useState<{ file: File; person: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');

  const unmatched = useMemo(() => rows.filter((r) => !r.person).length, [rows]);

  function addFiles(files: FileList | null) {
    if (!files) return;
    setRows((r) => [...r, ...Array.from(files).map((file) => ({ file, person: matchPerson(file.name, active) }))]);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (unmatched) return;
    setBusy(true);
    let done = 0;
    const failed: string[] = [];
    for (const r of rows) {
      setProgress(`Uploading ${done + 1} of ${rows.length}…`);
      try {
        const path = await uploadFile('pay-docs', `paystubs/${r.person}`, r.file);
        const { error } = await supabase.from('pay_documents').insert({
          kind: 'paystub', person_id: r.person, pay_period: period || null, file_name: r.file.name, storage_path: path,
        });
        if (error) {
          await supabase.storage.from('pay-docs').remove([path]);
          throw error;
        }
        done++;
      } catch (err) {
        failed.push(r.file.name);
        void reportError('pay/upload_paystub', err, `${r.file.name} could not be uploaded.`);
      }
    }
    setBusy(false);
    setProgress('');
    toast(`${done} paystub${done === 1 ? '' : 's'} uploaded${failed.length ? `, ${failed.length} failed` : ''}`, failed.length ? 'error' : 'ok');
    await onDone();
    if (!failed.length) onClose();
    else setRows((x) => x.filter((r) => failed.includes(r.file.name)));
  }

  return (
    <Modal title="Upload paystubs" onClose={onClose} wide
      footer={<>
        <span className="small muted">{progress || (unmatched ? `${unmatched} file(s) still need a person` : `${rows.length} file(s) ready`)}</span>
        <span className="spacer" />
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="stub-form" disabled={busy || !rows.length || unmatched > 0}>Upload</button>
      </>}>
      <form id="stub-form" onSubmit={submit} className="stack">
        <div className="form-grid">
          <Field label="Pay period"><input type="date" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
          <Field label="Files" hint="Select several at once. Each file is matched to a person by its name — check the matches below.">
            <input type="file" accept=".pdf,image/*" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </Field>
        </div>
        {rows.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>File</th><th>Person</th><th /></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.file.name}</td>
                    <td>
                      <select value={r.person} className={r.person ? '' : 'invalid'}
                        onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, person: e.target.value } : y)))}>
                        <option value="">Choose a person…</option>
                        {active.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                      </select>
                    </td>
                    <td><button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </form>
    </Modal>
  );
}

function UploadDeals({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const { teams } = useData();
  const [team, setTeam] = useState('');
  const [title, setTitle] = useState('');
  const [period, setPeriod] = useState(iso(new Date()));
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      for (const file of files) {
        const path = await uploadFile('pay-docs', `deals/${team}`, file);
        const { error } = await supabase.from('pay_documents').insert({
          kind: 'deals_paid', team_id: team, title: title.trim() || null, pay_period: period || null, file_name: file.name, storage_path: path,
        });
        if (error) {
          await supabase.storage.from('pay-docs').remove([path]);
          throw error;
        }
      }
      toast('Uploaded');
      await onDone();
      onClose();
    } catch (err) {
      setBusy(false);
      void reportError('pay/upload_deals_paid', err, 'The Deals Paid sheet could not be uploaded.');
    }
  }

  return (
    <Modal title="Upload Deals Paid" onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="deals-form" disabled={busy || !team || !files.length}>{busy ? 'Uploading…' : 'Upload'}</button></>}>
      <form id="deals-form" className="form-grid" onSubmit={submit}>
        <Field label="Team">
          <select required value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">Choose a team…</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Pay period"><input type="date" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
        <Field label="Title (optional)" wide><input placeholder="e.g. Wk 24" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="File(s)" wide hint="Visible to admins and the team's lead">
          <input type="file" multiple accept=".pdf,image/*,.xlsx,.csv" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
        </Field>
      </form>
    </Modal>
  );
}
