import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Badge, Card, Choice, Empty, Loading, Muted, Row, Screen, TeamDot } from '../../components/ui';
import { useData } from '../../lib/data';
import { formatRange, todayIso } from '../../lib/dates';
import { Trip } from '../../lib/types';

type View_ = 'upcoming' | 'needs' | 'flights' | 'past';

/** What's still missing on a trip, in plain words. */
export function tripGaps(t: Trip): string[] {
  const gaps: string[] = [];
  if (t.venue_status === 'missing') gaps.push('Venue');
  if (t.hotel_status === 'none') gaps.push('Hotel');
  if (t.beo_status === 'missing') gaps.push('BEO');
  if (t.cc_auth_status === 'missing') gaps.push('CC auth');
  return gaps;
}

export default function TravelScreen() {
  const { ready, trips, flights, teamOf, reload } = useData();
  const [view, setView] = useState<View_>('upcoming');
  const today = todayIso();

  const list = useMemo(() => {
    const upcoming = trips.filter((t) => t.end_date >= today);
    if (view === 'past') return trips.filter((t) => t.end_date < today).reverse();
    if (view === 'needs') return upcoming.filter((t) => tripGaps(t).length > 0);
    if (view === 'flights') return upcoming.filter((t) => t.flights_required || flights.some((f) => f.trip_id === t.id));
    return upcoming;
  }, [trips, flights, view, today]);

  if (!ready) return <Loading />;
  return (
    <Screen onRefresh={reload}>
      <Choice value={view} onChange={setView} options={[
        { value: 'upcoming', label: 'Upcoming' }, { value: 'needs', label: 'Needs info' },
        { value: 'flights', label: 'Flights' }, { value: 'past', label: 'Past' },
      ]} />
      <Card>
        {list.length === 0 ? <Empty>No trips here.</Empty> : list.map((t, i) => {
          const team = teamOf(t.team_id);
          const gaps = tripGaps(t);
          const live = t.start_date <= today && today <= t.end_date;
          return (
            <Row key={t.id} last={i === list.length - 1} onPress={() => router.push(`/travel/${t.id}`)}
              title={`${t.city}${t.state ? `, ${t.state}` : ''}`}
              sub={<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                {team && <TeamDot color={team.color} />}<Muted>{formatRange(t.start_date, t.end_date)}{team ? ` · ${team.name}` : ''}</Muted>
              </View>}
              right={live ? <Badge tone="blue">Now</Badge> : view !== 'past' && gaps.length ? <Badge tone="amber">{gaps.length} missing</Badge> : undefined} />
          );
        })}
      </Card>
    </Screen>
  );
}
