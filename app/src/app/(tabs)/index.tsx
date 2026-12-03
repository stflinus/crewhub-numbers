import { addDays, format } from 'date-fns';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { C } from '../../components/theme';
import { Badge, Card, Empty, IconName, Loading, Muted, Row, s, Screen, TeamDot } from '../../components/ui';
import { Ionicons } from '@expo/vector-icons';
import { canTravel, isAdmin, useAuth } from '../../lib/auth';
import { DASHBOARD_TRAVEL_DAYS } from '../../lib/config';
import { useData } from '../../lib/data';
import { formatDate, formatRange, formatTime, iso, todayIso } from '../../lib/dates';

export default function Home() {
  const { me } = useAuth();
  const { ready, trips, tripMembers, events, timeOff, teamOf, personName, unread, openTickets, reload, loadedAt } = useData();
  if (!ready || !me) return <Loading />;

  const today = todayIso();
  const horizon = iso(addDays(new Date(), DASHBOARD_TRAVEL_DAYS));
  const weekOut = addDays(new Date(), 7).getTime();
  const admin = isAdmin(me);

  const myTrips = trips.filter((t) => t.end_date >= today && t.start_date <= horizon
    && (tripMembers.some((m) => m.trip_id === t.id && m.person_id === me.id) || (!!me.team_id && t.team_id === me.team_id)));
  const soonEvents = events.filter((e) => !e.cancelled && new Date(e.ends_at ?? e.starts_at).getTime() >= loadedAt - 3600_000
    && new Date(e.starts_at).getTime() <= weekOut);
  const myTimeOff = timeOff.filter((t) => t.person_id === me.id && t.end_date >= today && t.status !== 'cancelled' && t.status !== 'denied');
  const pendingTimeOff = admin ? timeOff.filter((t) => t.status === 'pending' && t.end_date >= today) : [];
  const offToday = timeOff.filter((t) => t.status === 'approved' && t.start_date <= today && today <= t.end_date);

  return (
    <Screen onRefresh={reload}>
      <View>
        <Text style={s.h1}>Hi, {me.full_name.split(' ')[0]}</Text>
        <Muted>{format(new Date(), 'EEEE, MMMM d')}</Muted>
      </View>

      <Card title="Numbers" sub="Sales, show reports, expenses, and commissions">
        <Row icon="document-text-outline" title="Expenses" sub="Weekly reimbursement" onPress={() => router.push('/numbers/expenses')} />
        {admin && <Row icon="pie-chart-outline" title="P&L" sub="Show profit and loss" onPress={() => router.push('/numbers/profit-loss')} />}
        <Row icon="stats-chart-outline" title="Open Numbers" sub="Deals, reports, and pay preparation" onPress={() => router.push('/numbers')} last />
      </Card>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Tile icon="notifications-outline" label="Notifications" value={unread} onPress={() => router.push('/notifications')} />
        <Tile icon="chatbubbles-outline" label={admin ? 'Open tickets' : 'My open tickets'} value={openTickets} onPress={() => router.push('/help-desk')} />
        {admin
          ? <Tile icon="time-outline" label="Time off to review" value={pendingTimeOff.length} onPress={() => router.push('/time-off')} />
          : <Tile icon="umbrella-outline" label="Off today" value={offToday.length} onPress={() => router.push('/calendar')} />}
      </View>

      {canTravel(me) && (
        <Card title="Your upcoming trips" sub={`Next ${DASHBOARD_TRAVEL_DAYS} days`}>
          {myTrips.length === 0 ? <Empty>No trips coming up.</Empty> : myTrips.map((t, i) => {
            const team = teamOf(t.team_id);
            const missing = [t.venue_status === 'missing' && 'venue', t.hotel_status === 'none' && 'hotel'].filter(Boolean);
            return (
              <Row key={t.id} last={i === myTrips.length - 1} onPress={() => router.push(`/travel/${t.id}`)}
                title={`${t.city}${t.state ? `, ${t.state}` : ''}`}
                sub={<View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                  {team && <TeamDot color={team.color} />}<Muted>{formatRange(t.start_date, t.end_date)}{team ? ` · ${team.name}` : ''}</Muted>
                </View>}
                right={missing.length ? <Badge tone="amber">Needs {missing.join(' & ')}</Badge> : undefined} />
            );
          })}
        </Card>
      )}

      <Card title="This week">
        {soonEvents.length === 0 ? <Empty>Nothing on the calendar.</Empty> : soonEvents.map((e, i) => (
          <Row key={e.id} last={i === soonEvents.length - 1} onPress={() => router.push('/calendar')}
            title={e.title}
            sub={`${format(new Date(e.starts_at), 'EEE, MMM d')}${e.all_day ? '' : ` · ${formatTime(e.starts_at)}`}${e.location ? ` · ${e.location}` : ''}${e.team_id ? ` · ${teamOf(e.team_id)?.name ?? ''}` : ''}`} />
        ))}
      </Card>

      <Card title="My time off" right={<Pressable onPress={() => router.push('/time-off')}><Text style={{ color: C.accent, fontWeight: '700' }}>Request</Text></Pressable>}>
        {myTimeOff.length === 0 ? <Empty>No time off scheduled.</Empty> : myTimeOff.map((t, i) => (
          <Row key={t.id} last={i === myTimeOff.length - 1} title={formatRange(t.start_date, t.end_date)}
            right={<Badge tone={t.status === 'approved' ? 'green' : 'amber'}>{t.status === 'approved' ? 'Approved' : 'Pending'}</Badge>} />
        ))}
      </Card>

      {offToday.length > 0 && (
        <Card title="Out today">
          {offToday.map((t, i) => <Row key={t.id} last={i === offToday.length - 1} title={personName(t.person_id)} sub={`Back after ${formatDate(t.end_date)}`} />)}
        </Card>
      )}
    </Screen>
  );
}

function Tile({ icon, label, value, onPress }: { icon: IconName; label: string; value: number; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, { flex: 1, padding: 12, opacity: pressed ? 0.7 : 1 }]}>
      <Ionicons name={icon} size={20} color={C.accent} />
      <Text style={{ fontSize: 24, fontWeight: '800', color: value > 0 ? C.text : C.muted, marginTop: 6 }}>{value}</Text>
      <Text style={[s.small, { marginTop: 2 }]} numberOfLines={2}>{label}</Text>
    </Pressable>
  );
}
