import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge, Button, Card, Choice, DateField, Empty, Field, Loading, Muted, s, Screen, TeamDot } from '../components/ui';
import { isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatRange, todayIso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ROLE_LABEL, Team } from '../lib/types';

const COLORS = ['#2563eb', '#7c3aed', '#db2777', '#0d9488', '#16a34a', '#ea580c', '#ca8a04', '#0891b2', '#4f46e5', '#be123c'];

export default function TeamsScreen() {
  const { me } = useAuth();
  const { ready, teams, people, personName, teamOf, reload } = useData();
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  const [pending, setPending] = useState<Record<string, string | null>>({});
  if (!isAdmin(me)) return <Redirect href="/" />;
  if (!ready) return <Loading />;

  const active = people.filter((person) => person.staff_status === 'active')
    .map((person) => (person.id in pending ? { ...person, team_id: pending[person.id] } : person));

  async function moveTo(personId: string, teamId: string | null) {
    setPending((current) => ({ ...current, [personId]: teamId }));
    const { error } = await supabase.from('people').update({ team_id: teamId }).eq('id', personId);
    if (error) void reportError('teams/assign', error, 'The team could not be changed.');
    await reload();
    setPending((current) => { const next = { ...current }; delete next[personId]; return next; });
  }

  return (
    <Screen onRefresh={reload}>
      <Text style={s.h1}>Teams</Text>
      <Muted>Assign who is on each team. Roles are changed in People.</Muted>
      <Button title="Create team" onPress={() => setEditing('new')} />
      {editing && <TeamForm team={editing === 'new' ? undefined : editing} people={active} teams={teams} onClose={() => setEditing(null)} onSaved={reload} />}
      {teams.map((team) => {
        const members = active.filter((person) => person.team_id === team.id);
        const isOpen = open === team.id;
        return (
          <Card key={team.id} title={team.name} sub={`Team lead: ${team.lead_id ? personName(team.lead_id) : 'Not set'} · ${members.length} members${team.target_size != null ? ` · target ${team.target_size}` : ''}`}
            right={<TeamDot color={team.color} />}>
            {!team.is_active && <Badge>Archived</Badge>}
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
              <Button title="Edit" kind="ghost" small onPress={() => setEditing(team)} />
              <Button title={isOpen ? 'Close' : 'Members'} kind="ghost" small onPress={() => setOpen(isOpen ? null : team.id)} />
            </View>
            {isOpen ? active.map((person) => (
              <Button
                key={person.id}
                small
                kind={person.team_id === team.id ? 'primary' : 'ghost'}
                title={`${person.full_name} · ${ROLE_LABEL[person.role]}${person.team_id && person.team_id !== team.id ? ` · ${teamOf(person.team_id)?.name ?? ''}` : ''}`}
                onPress={() => void moveTo(person.id, person.team_id === team.id ? null : team.id)}
              />
            )) : members.length === 0 ? <Empty>No members.</Empty> : <Muted>{members.map((member) => member.full_name).join(', ')}</Muted>}
          </Card>
        );
      })}
      {teams.length === 0 && <Card><Empty>No teams yet. Create the first team.</Empty></Card>}
      <TempAssignments />
    </Screen>
  );
}

function TeamForm({
  team, people, teams, onClose, onSaved,
}: {
  team?: Team;
  people: { id: string; full_name: string; role: string; staff_status: string }[];
  teams: Team[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [f, setF] = useState({
    name: team?.name ?? '',
    color: team?.color ?? COLORS[teams.length % COLORS.length],
    lead_id: team?.lead_id ?? '',
    target_size: team?.target_size?.toString() ?? '',
    is_active: team?.is_active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const leads = people.filter((person) => person.staff_status === 'active' && (person.role === 'team_lead' || person.id === f.lead_id));

  async function save() {
    setBusy(true);
    const row = {
      name: f.name.trim(),
      color: f.color,
      lead_id: f.lead_id || null,
      target_size: f.target_size === '' ? null : Number(f.target_size),
      is_active: f.is_active,
    };
    const res = team
      ? await supabase.from('teams').update(row).eq('id', team.id).select('id').single()
      : await supabase.from('teams').insert(row).select('id').single();
    setBusy(false);
    if (res.error) return void reportError('teams/save', res.error, res.error.code === '23505' ? 'A team with that name already exists.' : 'The team could not be saved.');
    if (row.lead_id) await supabase.from('people').update({ team_id: (res.data as { id: string }).id }).eq('id', row.lead_id).is('team_id', null);
    toast('Team saved');
    await onSaved();
    onClose();
  }

  async function remove() {
    if (!team) return;
    const { error } = await supabase.from('teams').delete().eq('id', team.id);
    if (error) return void reportError('teams/delete', error, 'The team could not be deleted.');
    toast('Team deleted');
    await onSaved();
    onClose();
  }

  return (
    <Card title={team ? `Edit ${team.name}` : 'Create team'}>
      <Field label="Team name" value={f.name} onChangeText={(name) => setF({ ...f, name })} />
      <Choice label="Team lead" value={f.lead_id} options={[{ value: '', label: 'Not set' }, ...leads.map((person) => ({ value: person.id, label: person.full_name }))]} onChange={(lead_id) => setF({ ...f, lead_id })} />
      <Field label="Target staffing" hint="Blank means everyone on the team" value={f.target_size} keyboardType="number-pad" onChangeText={(target_size) => setF({ ...f, target_size })} />
      <Text style={s.label}>Color</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        {COLORS.map((color) => (
          <Pressable key={color} accessibilityLabel={color} onPress={() => setF({ ...f, color })} style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: color, borderWidth: f.color === color ? 3 : 0, borderColor: '#101828' }} />
        ))}
      </View>
      <Button title={f.is_active ? 'Active' : 'Archived'} kind="ghost" onPress={() => setF({ ...f, is_active: !f.is_active })} />
      <Button title={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={() => void save()} />
      {team && <Button title={confirmDelete ? 'Delete — members become unassigned' : 'Delete team'} kind="danger" onPress={() => confirmDelete ? void remove() : setConfirmDelete(true)} />}
      <Button title="Cancel" kind="ghost" onPress={onClose} />
    </Card>
  );
}

function TempAssignments() {
  const { people, teams, temps, personName, teamOf, reload } = useData();
  const [f, setF] = useState({ person_id: '', team_id: '', start_date: '', end_date: '', note: '' });
  const [busy, setBusy] = useState(false);
  const today = todayIso();
  const current = temps.filter((item) => item.end_date >= today);
  const activePeople = people.filter((person) => person.staff_status === 'active');
  const activeTeams = teams.filter((team) => team.is_active);

  async function add() {
    if (!f.person_id || !f.team_id || !f.start_date) return;
    setBusy(true);
    const { error } = await supabase.from('temp_assignments').insert({ ...f, end_date: f.end_date || f.start_date, note: f.note.trim() || null });
    setBusy(false);
    if (error) return void reportError('teams/temp_add', error, 'The temporary assignment could not be added.');
    setF({ person_id: '', team_id: '', start_date: '', end_date: '', note: '' });
    await reload();
  }

  async function remove(id: string) {
    const { error } = await supabase.from('temp_assignments').delete().eq('id', id);
    if (error) return void reportError('teams/temp_remove', error, 'Could not remove.');
    await reload();
  }

  return (
    <Card title="Temporary team members" sub="Add someone to a team for a date range. Their usual team stays the same.">
      <Choice label="Person" value={f.person_id} options={[{ value: '', label: 'Choose…' }, ...activePeople.map((person) => ({ value: person.id, label: `${person.full_name} · ${ROLE_LABEL[person.role]}` }))]} onChange={(person_id) => setF({ ...f, person_id })} />
      <Choice label="Helping team" value={f.team_id} options={[{ value: '', label: 'Choose…' }, ...activeTeams.map((team) => ({ value: team.id, label: team.name }))]} onChange={(team_id) => setF({ ...f, team_id })} />
      <DateField label="From" value={f.start_date} onChange={(start_date) => setF({ ...f, start_date })} />
      <DateField label="To" value={f.end_date} minimum={f.start_date || undefined} onChange={(end_date) => setF({ ...f, end_date })} />
      <Field label="Note" value={f.note} onChangeText={(note) => setF({ ...f, note })} />
      <Button title="Add" disabled={busy} onPress={() => void add()} />
      {current.length === 0 ? <Empty>No current or upcoming temporary assignments.</Empty> : current.map((item) => (
        <View key={item.id} style={{ marginTop: 10 }}>
          <Text style={s.rowTitle}>{personName(item.person_id)} → {teamOf(item.team_id)?.name}</Text>
          <Muted>{formatRange(item.start_date, item.end_date)}{item.note ? ` · ${item.note}` : ''}</Muted>
          <Button title="Remove" kind="ghost" small onPress={() => void remove(item.id)} />
        </View>
      ))}
    </Card>
  );
}
