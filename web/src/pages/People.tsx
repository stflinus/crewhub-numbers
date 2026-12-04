import { FormEvent, useMemo, useState } from 'react';
import { Badge, Card, ConfirmButton, Empty, Field, Modal, PageHeader, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ACCOUNT_LABEL, AccountStatus, OPERATIONS_ROLES, Person, Role, ROLE_LABEL, StaffStatus } from '../lib/types';

/** Calls the admin-only server function that sends invites and locks/unlocks/removes logins. */
export async function manageAccount(action: 'invite' | 'disable' | 'enable' | 'delete', personId: string) {
  const { data, error } = await supabase.functions.invoke('manage-account', { body: { action, personId } });
  if (error) {
    let msg = error.message;
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) msg = body.error;
    } catch { /* keep generic */ }
    throw new Error(msg);
  }
  return data as { ok: boolean; message?: string };
}

export default function People() {
  const { me } = useAuth();
  const { ready, people, teams, teamOf } = useData();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [team, setTeam] = useState('');
  const [staff, setStaff] = useState<StaffStatus | ''>('active');
  const [account, setAccount] = useState<AccountStatus | ''>('');
  const [editing, setEditing] = useState<Person | 'new' | null>(null);

  const rows = useMemo(() => people.filter((p) =>
    (!q || `${p.full_name} ${p.email}`.toLowerCase().includes(q.toLowerCase()))
    && (!role || p.role === role)
    && (!team || (team === 'none' ? !p.team_id : p.team_id === team))
    && (!staff || p.staff_status === staff)
    && (!account || p.account_status === account)), [people, q, role, team, staff, account]);

  if (!ready) return <Spinner />;
  const adminCount = people.filter((p) => p.role === 'admin' && p.staff_status === 'active').length;

  return (
    <>
      <PageHeader title="People" sub="Who they are, their role, their team, and account status"
        actions={<button className="btn btn-primary" onClick={() => setEditing('new')}>Add person</button>} />
      {adminCount > 3 && <p className="notice">{adminCount} people have full administrator access. Keep this list as short as possible.</p>}
      <Card>
        <div className="toolbar wrap">
          <input type="search" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={role} onChange={(e) => setRole(e.target.value as Role | '')} aria-label="Role">
            <option value="">All roles</option>
            {OPERATIONS_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
            <option value="">All teams</option><option value="none">No team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select value={staff} onChange={(e) => setStaff(e.target.value as StaffStatus | '')} aria-label="Staff status">
            <option value="">All staff</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <select value={account} onChange={(e) => setAccount(e.target.value as AccountStatus | '')} aria-label="Account status">
            <option value="">All accounts</option>
            {(Object.keys(ACCOUNT_LABEL) as AccountStatus[]).map((a) => <option key={a} value={a}>{ACCOUNT_LABEL[a]}</option>)}
          </select>
        </div>
        {rows.length === 0 ? <Empty>No one matches.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Role</th><th>Team</th><th>Staff</th><th>Account</th><th /></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.full_name}</strong>{p.id === me?.id && <span className="small muted"> (you)</span>}<div className="small muted">{p.email}</div></td>
                    <td>{ROLE_LABEL[p.role]}</td>
                    <td>{teamOf(p.team_id)?.name ?? <span className="muted">Not assigned</span>}</td>
                    <td><Badge tone={p.staff_status === 'active' ? 'green' : 'grey'}>{p.staff_status === 'active' ? 'Active' : 'Inactive'}</Badge></td>
                    <td><Badge tone={p.account_status === 'active' ? 'green' : p.account_status === 'disabled' ? 'red' : 'amber'}>{ACCOUNT_LABEL[p.account_status]}</Badge></td>
                    <td><button className="btn btn-ghost btn-sm" onClick={() => setEditing(p)}>Manage</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <PersonModal person={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function PersonModal({ person, onClose }: { person?: Person; onClose: () => void }) {
  const { me } = useAuth();
  const { teams, reload } = useData();
  const [f, setF] = useState({
    full_name: person?.full_name ?? '',
    email: person?.email ?? '',
    phone: person?.phone ?? '',
    role: person?.role ?? ('rep' as Role),
    team_id: person?.team_id ?? '',
    staff_status: person?.staff_status ?? ('active' as StaffStatus),
  });
  const [sendInvite, setSendInvite] = useState(true);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const isSelf = person?.id === me?.id;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const row = { ...f, full_name: f.full_name.trim(), email: f.email.trim().toLowerCase(), phone: f.phone.trim() || null, team_id: f.team_id || null };
    try {
      if (person) {
        const { error } = await supabase.from('people').update(row).eq('id', person.id);
        if (error) throw error;
        toast('Saved');
      } else {
        const { data, error } = await supabase.from('people').insert(row).select('id').single();
        if (error) throw error.code === '23505' ? new Error('Someone with that email already exists.') : error;
        if (sendInvite) {
          await manageAccount('invite', (data as { id: string }).id);
          toast(`Added — setup email sent to ${row.email}`);
        } else toast('Added');
      }
      await reload();
      onClose();
    } catch (err) {
      setBusy(false);
      void reportError('people/save', err, 'This person could not be saved.');
    }
  }

  async function act(action: 'invite' | 'disable' | 'enable' | 'delete') {
    try {
      const res = await manageAccount(action, person!.id);
      toast(res.message ?? 'Done');
      await reload();
      if (action === 'delete') onClose();
    } catch (err) {
      void reportError(`people/${action}`, err, 'That action could not be completed.');
    }
  }

  return (
    <Modal title={person ? `Manage ${person.full_name}` : 'Add person'} onClose={onClose} wide
      footer={<>
        {person && !isSelf && <ConfirmButton label="Delete person" confirmLabel="Delete permanently" onConfirm={() => act('delete')} />}
        <span className="spacer" />
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="person-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id="person-form" className="form-grid" onSubmit={save}>
        <Field label="Full name"><input required value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
        <Field label="Email" hint={person?.user_id ? 'This is also their sign-in email' : undefined}>
          <input required type="email" value={f.email} onChange={(e) => set('email', e.target.value)} disabled={!!person?.user_id} />
        </Field>
        <Field label="Phone"><input type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Role">
          <select value={f.role} onChange={(e) => set('role', e.target.value as Role)} disabled={isSelf}>
            {!(OPERATIONS_ROLES as readonly Role[]).includes(f.role) && (
              <option value={f.role}>{ROLE_LABEL[f.role]}</option>
            )}
            {OPERATIONS_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </Field>
        <Field label="Team">
          <select value={f.team_id} onChange={(e) => set('team_id', e.target.value)}>
            <option value="">Not assigned</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Staff status" hint="Inactive people can't sign in or see anything">
          <select value={f.staff_status} onChange={(e) => set('staff_status', e.target.value as StaffStatus)} disabled={isSelf}>
            <option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
        </Field>
        {!person && <label className="check wide"><input type="checkbox" checked={sendInvite} onChange={(e) => setSendInvite(e.target.checked)} /> Email them a link to set up their account</label>}
      </form>

      {person && (
        <div className="account-box">
          <h3>Account</h3>
          <p className="small">Status: <strong>{ACCOUNT_LABEL[person.account_status]}</strong></p>
          <div className="actions">
            {person.account_status !== 'disabled' && (
              <button className="btn btn-ghost btn-sm" onClick={() => void act('invite')}>
                {person.account_status === 'active' ? 'Send password reset email' : person.account_status === 'invited' ? 'Resend setup email' : 'Send setup email'}
              </button>
            )}
            {!isSelf && person.account_status !== 'disabled' && (
              <ConfirmButton label="Disable account" confirmLabel="Disable — they'll be signed out" className="btn btn-danger-ghost btn-sm" onConfirm={() => act('disable')} />
            )}
            {person.account_status === 'disabled' && <button className="btn btn-ghost btn-sm" onClick={() => void act('enable')}>Re-enable account</button>}
          </div>
        </div>
      )}
    </Modal>
  );
}
