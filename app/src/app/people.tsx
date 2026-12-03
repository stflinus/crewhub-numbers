import { Redirect } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text } from 'react-native';
import { Badge, Button, Card, Choice, Empty, Field, Loading, Muted, Row, s, Screen } from '../components/ui';
import { isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ACCOUNT_LABEL, OPERATIONS_ROLES, Person, ROLE_LABEL, Role, StaffStatus } from '../lib/types';

async function manageAccount(action: 'invite' | 'disable' | 'enable' | 'delete', personId: string) {
  const { data, error } = await supabase.functions.invoke('manage-account', { body: { action, personId } });
  if (error) {
    let msg = error.message;
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) msg = String(body.error);
    } catch { /* keep the function error */ }
    throw new Error(msg);
  }
  return data as { ok: boolean; message?: string };
}

export default function PeopleScreen() {
  const { me } = useAuth();
  const { ready, people, teams, teamOf, reload } = useData();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Person | 'new' | null>(null);
  if (!isAdmin(me)) return <Redirect href="/" />;
  if (!ready || !me) return <Loading />;

  const rows = people.filter((person) => !q || `${person.full_name} ${person.email}`.toLowerCase().includes(q.toLowerCase()));
  const adminCount = people.filter((person) => person.role === 'admin' && person.staff_status === 'active').length;

  return (
    <Screen onRefresh={reload}>
      <Text style={s.h1}>People</Text>
      <Muted>Who they are, their role, their team, and account status.</Muted>
      {adminCount > 3 && <Muted>{adminCount} people have full administrator access. Keep this list as short as possible.</Muted>}
      {editing ? (
        <PersonForm
          person={editing === 'new' ? undefined : editing}
          teams={teams}
          selfId={me.id}
          onClose={() => setEditing(null)}
          onSaved={async () => { await reload(); setEditing(null); }}
        />
      ) : (
        <Card>
          <Field label="Search" value={q} onChangeText={setQ} placeholder="Name or email" autoCapitalize="none" />
          <Button title="Add person" onPress={() => setEditing('new')} />
          {rows.length === 0 ? <Empty>No one matches.</Empty> : rows.map((person, index) => (
            <Row
              key={person.id}
              last={index === rows.length - 1}
              title={person.full_name}
              sub={`${ROLE_LABEL[person.role]} · ${teamOf(person.team_id)?.name ?? 'Not assigned'} · ${person.email}`}
              right={<Badge tone={person.account_status === 'active' ? 'green' : person.account_status === 'disabled' ? 'red' : 'amber'}>{ACCOUNT_LABEL[person.account_status]}</Badge>}
              onPress={() => setEditing(person)}
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}

function PersonForm({
  person, teams, selfId, onClose, onSaved,
}: {
  person?: Person;
  teams: { id: string; name: string }[];
  selfId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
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
  const [confirm, setConfirm] = useState<'delete' | 'disable' | null>(null);
  const isSelf = person?.id === selfId;
  const roleOptions = useMemo(() => {
    const extra = (OPERATIONS_ROLES as readonly string[]).includes(f.role) ? [] : [{ value: f.role, label: ROLE_LABEL[f.role] }];
    return [...extra, ...OPERATIONS_ROLES.map((role) => ({ value: role, label: ROLE_LABEL[role] }))];
  }, [f.role]);

  async function save() {
    setBusy(true);
    const row = {
      full_name: f.full_name.trim(),
      email: f.email.trim().toLowerCase(),
      phone: f.phone.trim() || null,
      role: f.role,
      team_id: f.team_id || null,
      staff_status: f.staff_status,
    };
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
      await onSaved();
    } catch (err) {
      setBusy(false);
      void reportError('people/save', err, 'This person could not be saved.');
    }
  }

  async function act(action: 'invite' | 'disable' | 'enable' | 'delete') {
    if (!person) return;
    try {
      const res = await manageAccount(action, person.id);
      toast(res.message ?? 'Done');
      setConfirm(null);
      if (action === 'delete') onClose();
      else await onSaved();
    } catch (err) {
      void reportError(`people/${action}`, err, 'That action could not be completed.');
    }
  }

  return (
    <Card title={person ? `Manage ${person.full_name}` : 'Add person'}>
      <Field label="Full name" value={f.full_name} onChangeText={(full_name) => setF({ ...f, full_name })} />
      <Field label="Email" hint={person?.user_id ? 'This is also their sign-in email' : undefined} value={f.email} autoCapitalize="none" keyboardType="email-address" editable={!person?.user_id} onChangeText={(email) => setF({ ...f, email })} />
      <Field label="Phone" value={f.phone} keyboardType="phone-pad" onChangeText={(phone) => setF({ ...f, phone })} />
      {isSelf ? <Text style={s.body}>Role {ROLE_LABEL[f.role]}</Text> : (
        <Choice label="Role" value={f.role} options={roleOptions} onChange={(role) => setF({ ...f, role })} />
      )}
      <Choice label="Team" value={f.team_id} options={[{ value: '', label: 'Not assigned' }, ...teams.map((team) => ({ value: team.id, label: team.name }))]} onChange={(team_id) => setF({ ...f, team_id })} />
      {isSelf ? <Text style={s.body}>Staff status {f.staff_status === 'active' ? 'Active' : 'Inactive'}</Text> : (
        <Choice label="Staff status" value={f.staff_status} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} onChange={(staff_status) => setF({ ...f, staff_status })} />
      )}
      {!person && (
        <Button title={sendInvite ? 'Setup email will be sent' : 'Save without a setup email'} kind="ghost" onPress={() => setSendInvite((value) => !value)} />
      )}
      {person && (
        <>
          <Muted>Account status: {ACCOUNT_LABEL[person.account_status]}</Muted>
          {person.account_status !== 'disabled' && (
            <Button
              title={person.account_status === 'active' ? 'Send password reset email' : person.account_status === 'invited' ? 'Resend setup email' : 'Send setup email'}
              kind="ghost"
              onPress={() => void act('invite')}
            />
          )}
          {!isSelf && person.account_status !== 'disabled' && (
            <Button title={confirm === 'disable' ? 'Disable — they will be signed out' : 'Disable account'} kind="danger" onPress={() => confirm === 'disable' ? void act('disable') : setConfirm('disable')} />
          )}
          {person.account_status === 'disabled' && <Button title="Re-enable account" kind="ghost" onPress={() => void act('enable')} />}
          {!isSelf && (
            <Button title={confirm === 'delete' ? 'Delete permanently' : 'Delete person'} kind="danger" onPress={() => confirm === 'delete' ? void act('delete') : setConfirm('delete')} />
          )}
        </>
      )}
      <Button title={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={() => void save()} />
      <Button title="Cancel" kind="ghost" onPress={onClose} />
    </Card>
  );
}
