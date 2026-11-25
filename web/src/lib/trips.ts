import { Flight, HOTEL_LABEL, ITEM_LABEL, ItemStatus, Trip } from './types';

export type TileState = 'ok' | 'warn' | 'missing' | 'na';
export interface Tile {
  key: string;
  label: string;
  value: string;
  state: TileState;
}

const itemTile = (key: string, label: string, s: ItemStatus): Tile => ({
  key,
  label,
  value: ITEM_LABEL[s],
  state: s === 'complete' ? 'ok' : s === 'not_required' ? 'na' : s === 'in_progress' ? 'warn' : 'missing',
});

/**
 * The single source of truth for a trip's status. The dashboard count, the travel
 * list and the trip page all use this, so they can never disagree.
 */
export function tripTiles(trip: Trip, memberCount: number, flights: Flight[]): Tile[] {
  const activeFlights = flights.filter((f) => f.trip_id === trip.id && f.status !== 'cancelled');
  const flightsNeeded = activeFlights.some((f) => f.status === 'needed');
  const flightTile: Tile = !trip.flights_required
    ? { key: 'flights', label: 'Flights', value: 'Not required', state: 'na' }
    : activeFlights.length === 0
      ? { key: 'flights', label: 'Flights', value: 'Missing', state: 'missing' }
      : flightsNeeded
        ? { key: 'flights', label: 'Flights', value: 'Some still needed', state: 'warn' }
        : { key: 'flights', label: 'Flights', value: 'Booked', state: 'ok' };

  const hotelState: TileState =
    trip.hotel_status === 'booked' ? 'ok' : trip.hotel_status === 'not_required' ? 'na'
      : trip.hotel_status === 'selected' ? 'warn' : 'missing';

  return [
    {
      key: 'team',
      label: 'Team',
      value: trip.team_id && memberCount > 0 ? `${memberCount} going` : 'Missing',
      state: trip.team_id && memberCount > 0 ? 'ok' : 'missing',
    },
    itemTile('venue', 'Venue', trip.venue_status),
    { key: 'hotel', label: 'Hotel', value: HOTEL_LABEL[trip.hotel_status], state: hotelState },
    flightTile,
    itemTile('beo', 'BEO', trip.beo_status),
    itemTile('cc_auth', 'CC Auth', trip.cc_auth_status),
  ];
}

export const tripIssues = (tiles: Tile[]) => tiles.filter((t) => t.state === 'missing' || t.state === 'warn');

export const tripPlace = (t: Pick<Trip, 'city' | 'state'>) => (t.state ? `${t.city}, ${t.state}` : t.city);
