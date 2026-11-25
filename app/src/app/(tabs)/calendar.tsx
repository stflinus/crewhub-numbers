import { Ionicons } from '@expo/vector-icons';
import { addMonths, endOfMonth, format, startOfMonth } from 'date-fns';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { C } from '../../components/theme';
import { Badge, Card, Choice, Empty, Loading, Muted, s, Screen, TeamDot } from '../../components/ui';
import { canTravel, useAuth } from '../../lib/auth';
import { useData } from '../../lib/data';
import { covers, daysBetween, formatTime, iso, todayIso } from '../../lib/dates';
import { EVENT_TYPE_LABEL } from '../../lib/types';

interface Item { key: string; title: string; sub?: string; color?: string; kind: 'trip' | 'event' | 'off'; onPress?: () => void }

export default function CalendarScreen() {
  const { me } = useAuth();
  const { ready, trips, events, timeOff, teams, teamOf, personName, reload } = useData();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [team, setTeam] = useState('all');

  const days = useMemo(() => {
    const first = iso(startOfMonth(month));
    const last = iso(endOfMonth(month));
    const showTrips = canTravel(me);
    const out: { day: string; items: Item[] }[] = [];
    for (const day of daysBetween(first, last)) {
      const items: Item[] = [];
      if (showTrips) {
        for (const t of trips) {
          if (!covers(t.start_date, t.end_date, day) || (team !== 'all' && t.team_id !== team)) continue;
          const tm = teamOf(t.team_id);
          items.push({ key: `t${t.id}`, kind: 'trip', title: `${t.city}${t.state ? `, ${t.state}` : ''}`, sub: tm?.name, color: tm?.color,
            onPress: () => router.push(`/travel/${t.id}`) });
        }
      }
      for (const e of events) {
        if (e.cancelled || iso(new Date(e.starts_at)) > day || iso(new Date(e.ends_at ?? e.starts_at)) < day) continue;
        if (team !== 'all' && e.team_id && e.team_id !== team) continue;
        items.push({ key: `e${e.id}`, kind: 'event', title: e.title, color: teamOf(e.team_id)?.color,
          sub: [EVENT_TYPE_LABEL[e.event_type], e.all_day ? 'All day' : formatTime(e.starts_at), e.location, e.team_id ? teamOf(e.team_id)?.name : 'Everyone']
            .filter(Boolean).join(' · ') });
      }
      for (const o of timeOff) {
        if (o.status !== 'approved' || !covers(o.start_date, o.end_date, day)) continue;
        items.push({ key: `o${o.id}`, kind: 'off', title: `${personName(o.person_id)} — off` });
      }
      if (items.length) out.push({ day, items });
    }
    return out;
  }, [month, team, trips, events, timeOff, teamOf, personName, me]);

  if (!ready) return <Loading />;
  const today = todayIso();
  const activeTeams = teams.filter((t) => t.is_active);

  return (
    <Screen onRefresh={reload}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => setMonth((m) => addMonths(m, -1))} hitSlop={12} accessibilityLabel="Previous month">
          <Ionicons name="chevron-back" size={26} color={C.accent} />
        </Pressable>
        <Pressable onPress={() => setMonth(startOfMonth(new Date()))}>
          <Text style={[s.h1, { fontSize: 21 }]}>{format(month, 'MMMM yyyy')}</Text>
        </Pressable>
        <Pressable onPress={() => setMonth((m) => addMonths(m, 1))} hitSlop={12} accessibilityLabel="Next month">
          <Ionicons name="chevron-forward" size={26} color={C.accent} />
        </Pressable>
      </View>
      {activeTeams.length > 1 && (
        <Choice value={team} onChange={setTeam} options={[{ value: 'all', label: 'All teams' }, ...activeTeams.map((t) => ({ value: t.id, label: t.name }))]} />
      )}
      {days.length === 0 ? <Card><Empty>Nothing scheduled this month.</Empty></Card> : days.map(({ day, items }) => (
        <Card key={day} title={format(new Date(`${day}T12:00:00`), 'EEEE, MMM d')} right={day === today ? <Badge tone="blue">Today</Badge> : undefined}>
          {items.map((it) => (
            <Pressable key={it.key} onPress={it.onPress} disabled={!it.onPress}
              style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 7 }}>
              <View style={{ marginTop: 5 }}><TeamDot color={it.kind === 'off' ? '#98a2b3' : it.color ?? C.accent} /></View>
              <View style={{ flex: 1 }}>
                <Text style={[s.body, it.kind === 'trip' && { fontWeight: '700' }]}>{it.kind === 'trip' ? '✈︎ ' : ''}{it.title}</Text>
                {it.sub ? <Muted>{it.sub}</Muted> : null}
              </View>
              {it.onPress && <Ionicons name="chevron-forward" size={16} color="#98a2b3" />}
            </Pressable>
          ))}
        </Card>
      ))}
    </Screen>
  );
}
