import { FormEvent, useState } from 'react';
import { Badge, Card, ConfirmButton, Empty, Field, Modal, PageHeader, Spinner, TeamDot } from '../components/ui';
import { useData } from '../lib/data';
import { formatRange, todayIso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ROLE_LABEL, Team } from '../lib/types';

const COLORS = ['#2563eb', '#7c3aed', '#db2777', '#0d9488', '#16a34a', '#ea580c', '#ca8a04', '#0891b2', '#4f46e5', '#be123c'];

export default function Teams() {
  const { ready, teams, people, personName, teamOf, reload } = useData();
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  // Shows a change immediately while it saves.
  const [pending, setPending] = useState<Record<string, string | null>>({});

  async function moveTo(personId: string, teamId: string | null) {
    setPending((x) => ({ ...x, [personId]: teamId }));
    const { error } = await supabase.from('people').update({ team_id: teamId }).eq('id', personId);
    if (error) void reportError('teams/assign', error, 'The team could not be changed.');
    await reload();
    setPending((x) => { const y = { ...x }; delete y[personId]; return y; });
  }

  if (!ready) return <Spinner />;
  const active = people.filter((p) => p.staff_status === 'active')
    .map((p) => (p.id in pending ? { ...p, team_id: pending[p.id] } : p));
  const noTeam = active.filter((p) => !p.team_id && (p.role === 'rep' || p.role === 'team_lead'));

  return (
    <>
      <PageHeader title="Teams" sub="Assign who is on each team. Checking someone moves them from their current team. Roles are changed in People."
        actions={<button className="btn btn-primary" onClick={() => setEditing('new')}>Create team</button>} />

      {noTeam.length > 0 && <p className="notice">Active staff with no team: {noTeam.map((p) => p.full_name).join(', ')}</p>}

      <div className="stack">
        {teams.map((t) => {
          const members = active.filter((p) => p.team_id === t.id);
          const isOpen = open === t.id;
          return (
            <Card key={t.id} title={<><TeamDot color={t.color} /> {t.name} {!t.is_active && <Badge>Archived</Badge>}</>}
              sub={`Team Lead: ${t.lead_id ? personName(t.lead_id) : 'Not set'} · ${members.length} members${t.target_size != null ? ` · target ${t.target_size}` : ''}`}
              actions={<>
                <button className="btn btn-ghost btn-sm" onClick={() => setEditing(t)}>Edit</button>
                <button className="btn btn-ghost btn-sm" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : t.id)}>{isOpen ? 'Close' : 'Members'}</button>
              </>}>
              {isOpen ? (
                <div className="check-grid">
                  {active.map((p) => (
                    <label key={p.id} className={`check ${p.team_id && p.team_id !== t.id ? 'dim' : ''}`}>
                      <input type="checkbox" checked={p.team_id === t.id} onChange={(e) => void moveTo(p.id, e.target.checked ? t.id : null)} />
                      {p.full_name} <span className="small muted">· {ROLE_LABEL[p.role]}{p.team_id && p.team_id !== t.id ? ` · ${teamOf(p.team_id)?.name}` : ''}</span>
                    </label>
                  ))}
                </div>
              ) : members.length === 0 ? <Empty>No members.</Empty> : (
                <p className="small">{members.map((m) => m.full_name).join(', ')}</p>
              )}
            </Card>
          );
        })}
        {teams.length === 0 && <Card><Empty>No teams yet. Create your first team.</Empty></Card>}

        <TempAssignments />
      </div>
      {editing && <TeamModal team={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function TeamModal({ team, onClose }: { team?: Team; onClose: () => void }) {
  const { people, teams, reload } = useData();
  const [f, setF] = useState({
    name: team?.name ?? '',
    color: team?.color ?? COLORS[teams.length % COLORS.length],
    lead_id: team?.lead_id ?? '',
    target_size: team?.target_size?.toString() ?? '',
    is_active: team?.is_active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const row = { name: f.name.trim(), color: f.color, lead_id: f.lead_id || null, target_size: f.target_size === '' ? null : Number(f.target_size), is_active: f.is_active };
    const res = team
      ? await supabase.from('teams').update(row).eq('id', team.id).select('id').single()
      : await supabase.from('teams').insert(row).select('id').single();
    setBusy(false);
    if (res.error) return void reportError('teams/save', res.error, res.error.code === '23505' ? 'A team with that name already exists.' : 'The team could not be saved.');
    // A lead with no team becomes a member of the team they lead.
    if (row.lead_id) await supabase.from('people').update({ team_id: (res.data as { id: string }).id }).eq('id', row.lead_id).is('team_id', null);
    toast('Team saved');
    await reload();
    onClose();
  }

  async function remove() {
    const { error } = await supabase.from('teams').delete().eq('id', team!.id);
    if (error) return void reportError('teams/delete', error, 'The team could not be deleted.');
    toast('Team deleted');
    await reload();
    onClose();
  }

  const leads = people.filter((p) => p.staff_status === 'active' && (p.role === 'team_lead' || p.id === f.lead_id));
  return (
    <Modal title={team ? `Edit ${team.name}` : 'Create team'} onClose={onClose}
      footer={<>
        {team && <ConfirmButton label="Delete team" confirmLabel="Delete — members become unassigned" onConfirm={remove} />}
        <span className="spacer" />
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="team-form" disabled={busy}>Save</button>
      </>}>
      <form id="team-form" className="form-grid" onSubmit={save}>
        <Field label="Team name"><input required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Team lead" hint="Only people with the Team Lead role are listed">
          <select value={f.lead_id} onChange={(e) => set('lead_id', e.target.value)}>
            <option value="">Not set</option>
            {leads.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Target staffing" hint="Blank = everyone on the team">
          <input type="number" min={0} value={f.target_size} onChange={(e) => set('target_size', e.target.value)} />
        </Field>
        <Field label="Color">
          <div className="swatches">
            {COLORS.map((c) => (
              <button type="button" key={c} className={`swatch ${f.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => set('color', c)} aria-label={c} />
            ))}
          </div>
        </Field>
        <label className="check"><input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Active</label>
      </form>
    </Modal>
  );
}

function TempAssignments() {
  const { people, teams, temps, personName, teamOf, reload } = useData();
  const [f, setF] = useState({ person_id: '', team_id: '', start_date: '', end_date: '', note: '' });
  const [busy, setBusy] = useState(false);
  const today = todayIso();
  const current = temps.filter((t) => t.end_date >= today);

  async function add(e: FormEvent) {
    e.preventDefault();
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
      <form className="form-grid" onSubmit={add}>
        <Field label="Person">
          <select required value={f.person_id} onChange={(e) => setF({ ...f, person_id: e.target.value })}>
            <option value="">Choose…</option>
            {people.filter((p) => p.staff_status === 'active').map((p) => <option key={p.id} value={p.id}>{p.full_name} · {ROLE_LABEL[p.role]}</option>)}
          </select>
        </Field>
        <Field label="Helping team">
          <select required value={f.team_id} onChange={(e) => setF({ ...f, team_id: e.target.value })}>
            <option value="">Choose…</option>
            {teams.filter((t) => t.is_active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="From"><input type="date" required value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
        <Field label="To"><input type="date" value={f.end_date} min={f.start_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
        <Field label="Note"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <div className="field"><span>&nbsp;</span><button className="btn btn-primary" disabled={busy}>Add</button></div>
      </form>
      {current.length === 0 ? <Empty>No current or upcoming temporary assignments.</Empty> : (
        <ul className="doc-list">
          {current.map((t) => (
            <li key={t.id}>
              <div><strong>{personName(t.person_id)}</strong> → {teamOf(t.team_id)?.name}<div className="small muted">{formatRange(t.start_date, t.end_date)}{t.note ? ` · ${t.note}` : ''}</div></div>
              <ConfirmButton label="Remove" confirmLabel="Remove" className="btn btn-danger-ghost btn-sm" onConfirm={() => remove(t.id)} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
