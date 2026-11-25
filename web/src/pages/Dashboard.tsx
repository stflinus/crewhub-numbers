import { addDays } from 'date-fns';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Card, Empty, Spinner, TeamDot } from '../components/ui';
import { DASHBOARD_TRAVEL_DAYS } from '../config';
import { isTravel, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDate, formatRange, iso, todayIso } from '../lib/dates';
import { staffingFor, tripConflicts } from '../lib/staffing';
import { tripIssues, tripPlace, tripTiles } from '../lib/trips';
import { ROLE_LABEL } from '../lib/types';
import { TripFormModal } from './Travel';

export default function Dashboard() {
  const { me } = useAuth();
  const data = useData();
  const { ready, teams, people, temps, trips, tripMembers, flights, timeOff, teamOf, personName } = data;
  const [day, setDay] = useState(todayIso());
  const [newTrip, setNewTrip] = useState(false);

  const staffing = useMemo(() => staffingFor(day, teams, people, temps, timeOff), [day, teams, people, temps, timeOff]);
  const horizon = iso(addDays(new Date(), DASHBOARD_TRAVEL_DAYS));
  const today = todayIso();

  const upcoming = useMemo(() => trips
    .filter((t) => t.end_date >= today && t.start_date <= horizon)
    .map((t) => {
      const tiles = tripTiles(t, tripMembers.filter((m) => m.trip_id === t.id).length, flights);
      return { trip: t, tiles, issues: tripIssues(tiles) };
    }), [trips, tripMembers, flights, today, horizon]);

  const needsAttention = upcoming.filter((u) => u.issues.length > 0);
  const conflicts = useMemo(() => tripConflicts(trips, tripMembers, timeOff, people, today), [trips, tripMembers, timeOff, people, today]);
  const pending = timeOff.filter((t) => t.status === 'pending' && t.end_date >= today);
  const unassigned = people.filter((p) => p.staff_status === 'active' && !p.team_id && (p.role === 'rep' || p.role === 'team_lead'));
  const short = staffing.filter((s) => !s.staffed);

  if (!ready) return <Spinner />;

  return (
    <>
      <div className="stat-row">
        <div className="stat"><strong>{staffing.length}</strong> teams</div>
        <div className={`stat ${short.length ? 'warn' : ''}`}><strong>{short.length}</strong> short-staffed</div>
        <div className={`stat ${needsAttention.length ? 'warn' : ''}`}><strong>{needsAttention.length}</strong> trips need attention</div>
        <div className={`stat ${conflicts.length ? 'warn' : ''}`}><strong>{conflicts.length}</strong> time-off conflicts</div>
        {me?.role === 'admin' && <div className={`stat ${pending.length ? 'warn' : ''}`}><strong>{pending.length}</strong> requests to review</div>}
      </div>

      <div className="grid-2">
        <Card title="Staffing" sub={`Who is available on ${formatDate(day)}, including time off and people helping another team.`}
          actions={<input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Staffing date" />}>
          {staffing.length === 0 ? <Empty>No teams yet.</Empty> : (
            <div className="stack">
              {staffing.map((s) => (
                <div key={s.team.id} className="team-card">
                  <div className="row-between">
                    <strong><TeamDot color={s.team.color} /> {s.team.name}</strong>
                    <strong>{s.available}/{s.target}</strong>
                  </div>
                  <div className="small">Team Lead: {s.team.lead_id ? personName(s.team.lead_id) : 'Not set'}</div>
                  <div className="small muted">{s.available} available · {s.members.length} working with this team</div>
                  {s.off.length > 0 && <div className="small">Off: {s.off.map((p) => p.full_name).join(', ')}</div>}
                  {s.helpers.length > 0 && <div className="small">Helping: {s.helpers.map((p) => p.full_name).join(', ')}</div>}
                  {s.lentOut.length > 0 && <div className="small">Helping another team: {s.lentOut.map((p) => p.full_name).join(', ')}</div>}
                  <Badge tone={s.staffed ? 'green' : 'red'}>{s.staffed ? 'Staffed' : `Short ${s.target - s.available}`}</Badge>
                </div>
              ))}
              {unassigned.length > 0 && me?.role === 'admin' && (
                <div className="team-card dashed">
                  <strong>No team assigned</strong>
                  <div className="small">{unassigned.map((p) => `${p.full_name} (${ROLE_LABEL[p.role]})`).join(', ')}</div>
                  <Link to="/teams" className="small">Assign in Teams →</Link>
                </div>
              )}
            </div>
          )}
        </Card>

        <div className="stack">
          <Card title="Time-off & staffing alerts" sub="Time off that overlaps a trip, and requests waiting for a decision">
            {conflicts.length === 0 && pending.length === 0 ? <Empty>Nothing needs attention.</Empty> : (
              <ul className="alert-list">
                {conflicts.map((c) => (
                  <li key={`${c.trip.id}-${c.timeOff.id}`} className="alert">
                    <strong>{c.person.full_name}</strong> has {c.timeOff.status} time off {formatRange(c.timeOff.start_date, c.timeOff.end_date)}
                    {' '}during the <Link to={`/travel/${c.trip.id}`}>{tripPlace(c.trip)}</Link> trip ({formatRange(c.trip.start_date, c.trip.end_date)}).
                  </li>
                ))}
                {me?.role === 'admin' && pending.map((t) => (
                  <li key={t.id} className="alert info">
                    <strong>{personName(t.person_id)}</strong> requested time off {formatRange(t.start_date, t.end_date)}.{' '}
                    <Link to="/time-off">Review</Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Travel needing attention" sub={`Trips in the next ${DASHBOARD_TRAVEL_DAYS} days with missing items`}
            actions={<Link className="btn btn-ghost btn-sm" to="/travel">Open Travel</Link>}>
            {needsAttention.length === 0 ? <Empty>All upcoming trips are complete.</Empty> : (
              <ul className="alert-list">
                {needsAttention.map(({ trip, issues }) => (
                  <li key={trip.id} className="alert">
                    <Link to={`/travel/${trip.id}`}><strong>{teamOf(trip.team_id)?.name ?? 'No team'} — {tripPlace(trip)}</strong></Link>
                    <div className="small">{formatRange(trip.start_date, trip.end_date)} · {issues.length} {issues.length === 1 ? 'issue' : 'issues'}: {issues.map((i) => i.label).join(', ')}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Upcoming travel" sub="Open a trip for hotel, documents, and flights"
            actions={isTravel(me) && <button className="btn btn-primary btn-sm" onClick={() => setNewTrip(true)}>New Trip</button>}>
            {upcoming.length === 0 ? <Empty>No trips in the next {DASHBOARD_TRAVEL_DAYS} days.</Empty> : (
              <div className="stack">
                {upcoming.map(({ trip, tiles }) => {
                  const team = teamOf(trip.team_id);
                  return (
                    <Link key={trip.id} to={`/travel/${trip.id}`} className="trip-card" style={{ borderLeftColor: team?.color ?? '#999' }}>
                      <strong><TeamDot color={team?.color ?? '#999'} /> {team?.name ?? 'No team'}</strong>
                      <div className="trip-place">{tripPlace(trip)}</div>
                      <div className="small muted">{formatRange(trip.start_date, trip.end_date)}{trip.hotel_name ? ` · ${trip.hotel_name}` : ''}</div>
                      <div className="chips">
                        {tiles.filter((t) => t.key !== 'team').map((t) => (
                          <span key={t.key} className={`chip chip-${t.state}`}>{t.label}: {t.value}</span>
                        ))}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
      {newTrip && <TripFormModal onClose={() => setNewTrip(false)} />}
    </>
  );
}
