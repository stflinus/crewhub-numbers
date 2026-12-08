import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import { C } from '../../components/theme';
import { Badge, Card, Empty, Loading, Muted, Row, s, Screen, TeamDot } from '../../components/ui';
import { isTravel, useAuth } from '../../lib/auth';
import { WEB_URL } from '../../lib/config';
import { useData } from '../../lib/data';
import { formatDateTime, formatRange } from '../../lib/dates';
import { reportError } from '../../lib/errors';
import { openFile } from '../../lib/files';
import { supabase } from '../../lib/supabase';
import { FLIGHT_DIRECTION_LABEL, FLIGHT_STATUS_LABEL, HOTEL_LABEL, ITEM_LABEL, ItemStatus, TripDocument } from '../../lib/types';
import * as WebBrowser from 'expo-web-browser';

const toneOf = (st: string) => (st === 'complete' || st === 'booked' ? 'green' : st === 'missing' || st === 'none' ? 'red' : st === 'not_required' ? 'grey' : 'amber');
const DOC_LABEL: Record<TripDocument['doc_type'], string> = { beo: 'BEO', cc_auth: 'CC authorization', hotel: 'Hotel', contract: 'Contract', other: 'Document' };

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useAuth();
  const { ready, trips, tripMembers, flights, teamOf, personName, reload } = useData();
  const [docs, setDocs] = useState<TripDocument[] | null>(null);

  const loadDocs = useCallback(async () => {
    const { data, error } = await supabase.from('trip_documents').select('*').eq('trip_id', id).order('uploaded_at', { ascending: false });
    if (error) return void reportError('trip/documents', error, 'Trip documents could not be loaded.', `/travel/${id}`);
    setDocs(data as TripDocument[]);
  }, [id]);
  useEffect(() => {
    let cancelled = false;
    void supabase.from('trip_documents').select('*').eq('trip_id', id).order('uploaded_at', { ascending: false }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) return void reportError('trip/documents', error, 'Trip documents could not be loaded.', `/travel/${id}`);
      setDocs(data as TripDocument[]);
    });
    return () => { cancelled = true; };
  }, [id]);

  if (!ready) return <Loading />;
  const trip = trips.find((t) => t.id === id);
  if (!trip) return <Screen><Card><Empty>This trip does not exist, or you do not have access to it.</Empty></Card></Screen>;

  const team = teamOf(trip.team_id);
  const members = tripMembers.filter((m) => m.trip_id === trip.id).map((m) => m.person_id)
    .sort((a, b) => personName(a).localeCompare(personName(b)));
  const tripFlights = flights.filter((f) => f.trip_id === trip.id)
    .sort((a, b) => Number(b.person_id === me?.id) - Number(a.person_id === me?.id));
  const place = `${trip.city}${trip.state ? `, ${trip.state}` : ''}`;
  const map = (addr: string) => Linking.openURL(Platform.OS === 'ios' ? `http://maps.apple.com/?q=${encodeURIComponent(addr)}` : `geo:0,0?q=${encodeURIComponent(addr)}`);

  async function openDoc(doc: TripDocument) {
    const ok = await openFile('trip-docs', doc.storage_path, doc.file_name, 'trip/open_document');
    if (ok) void supabase.rpc('log_client_activity', { p_event: 'Trip document opened', p_description: doc.file_name });
  }

  const tiles: [string, string, string][] = [
    ['Venue', trip.venue_status, ITEM_LABEL[trip.venue_status]],
    ['Hotel', trip.hotel_status, HOTEL_LABEL[trip.hotel_status]],
    ['BEO', trip.beo_status, ITEM_LABEL[trip.beo_status as ItemStatus]],
    ['CC auth', trip.cc_auth_status, ITEM_LABEL[trip.cc_auth_status as ItemStatus]],
  ];

  return (
    <Screen onRefresh={async () => { await Promise.all([reload(), loadDocs()]); }}>
      <Stack.Screen options={{ title: trip.city }} />
      <View>
        <Text style={s.h1}>{place}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
          {team && <TeamDot color={team.color} />}
          <Muted>{formatRange(trip.start_date, trip.end_date)}{team ? ` · ${team.name}` : ''}</Muted>
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {tiles.map(([label, st, text]) => (
          <View key={label} style={[s.card, { flexBasis: '47%', flexGrow: 1, padding: 12, gap: 6 }]}>
            <Muted>{label}</Muted>
            <Badge tone={toneOf(st)}>{text}</Badge>
          </View>
        ))}
      </View>

      <Card title="Venue">
        {trip.venue_name ? <Text style={[s.body, { fontWeight: '700' }]}>{trip.venue_name}</Text> : <Empty>Not set yet.</Empty>}
        {trip.venue_address && <Link text={trip.venue_address} icon="map-outline" onPress={() => map(trip.venue_address!)} />}
      </Card>

      <Card title="Hotel">
        {trip.hotel_name ? <Text style={[s.body, { fontWeight: '700' }]}>{trip.hotel_name}</Text> : <Empty>Not set yet.</Empty>}
        {trip.hotel_address && <Link text={trip.hotel_address} icon="map-outline" onPress={() => map(trip.hotel_address!)} />}
        {trip.hotel_phone && <Link text={trip.hotel_phone} icon="call-outline" onPress={() => Linking.openURL(`tel:${trip.hotel_phone!.replace(/[^\d+]/g, '')}`)} />}
        {trip.hotel_confirmation && <Muted style={{ marginTop: 6 }}>Confirmation: {trip.hotel_confirmation}</Muted>}
      </Card>

      <Card title="Flights">
        {tripFlights.length === 0 ? <Empty>{trip.flights_required ? 'Flights are needed but none are booked yet.' : 'No flights for this trip.'}</Empty>
          : tripFlights.map((f, i) => (
            <Row key={f.id} last={i === tripFlights.length - 1}
              title={`${f.person_id === me?.id ? 'You' : personName(f.person_id)} · ${FLIGHT_DIRECTION_LABEL[f.direction]}`}
              sub={[
                [f.airline, f.flight_number].filter(Boolean).join(' '),
                [f.depart_airport, f.arrive_airport].filter(Boolean).join(' → '),
                f.depart_at ? formatDateTime(f.depart_at) : null,
                f.confirmation ? `Conf. ${f.confirmation}` : null,
              ].filter(Boolean).join(' · ')}
              right={<Badge tone={f.status === 'booked' ? 'green' : f.status === 'cancelled' ? 'grey' : 'amber'}>{FLIGHT_STATUS_LABEL[f.status]}</Badge>} />
          ))}
      </Card>

      <Card title={`Who's going (${members.length})`}>
        {members.length === 0 ? <Empty>Nobody added yet.</Empty>
          : <Text style={s.body}>{members.map((p) => (p === me?.id ? `${personName(p)} (you)` : personName(p))).join(', ')}</Text>}
      </Card>

      <Card title="Documents">
        {docs === null ? <Muted>Loading…</Muted> : docs.length === 0 ? <Empty>No documents.</Empty> : docs.map((doc, i) => (
          <Row key={doc.id} last={i === docs.length - 1} icon="document-text-outline" onPress={() => void openDoc(doc)}
            title={doc.file_name} sub={DOC_LABEL[doc.doc_type]} />
        ))}
      </Card>

      {trip.notes ? <Card title="Notes"><Text style={s.body}>{trip.notes}</Text></Card> : null}

      {isTravel(me) && !!WEB_URL && (
        <Pressable onPress={() => void WebBrowser.openBrowserAsync(`${WEB_URL}/travel/${trip.id}`)}>
          <Text style={{ color: C.accent, textAlign: 'center', fontWeight: '600' }}>Edit this trip on the website</Text>
        </Pressable>
      )}
    </Screen>
  );
}

function Link({ text, icon, onPress }: { text: string; icon: React.ComponentProps<typeof Ionicons>['name']; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
      <Ionicons name={icon} size={17} color={C.accent} />
      <Text style={{ color: C.accent, fontSize: 15, flex: 1 }}>{text}</Text>
    </Pressable>
  );
}
