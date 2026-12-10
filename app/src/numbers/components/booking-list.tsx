import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  BOOKING_STATUSES,
  BOOKING_WINDOWS,
  bookingChoices,
  bookingStatus,
  bookingStatusLabel,
  bookingSummary,
  centralToday,
  clearedBookingFilters,
  clientName,
  eventDates,
  groupByEvent,
  matchingBookings,
  windowStart,
  type BookingFilters,
} from '../lib/bookings';
import {
  draftFromManagedBooking,
  emptyConvertDraft,
  emptyManualBookingDraft,
  mergeBookingRows,
  seminarChoicesFromBookings,
  validateConvertToDealDraft,
  validateManualBookingDraft,
  type ConvertToDealDraft,
  type ManagedBookingRow,
  type ManualBookingDraft,
} from '../lib/booking-management';
import { TOUR_SHOW_CODES } from '../lib/deal-corrections';
import { addRep, directoryLabel, MAX_CORRECTION_REPS, removeRep } from '../lib/deal-correction-form';
import { loadBookings } from '../lib/load-bookings';
import {
  claimManifestBooking,
  convertTourToWrittenDeal,
  loadManagedBookings,
  saveManualBooking,
} from '../lib/load-booking-management';
import { loadEmployeeDirectory } from '../lib/employee-directory';
import { useEmployeeSession } from '../lib/employee-session';
import { setDealStatus } from '../lib/set-deal-status';
import { dealStatusLabel, type DealStatus } from '../lib/parse-deals';
import type { DirectoryRow } from '../lib/parse-employee-directory';
import { Button, Muted } from '../../components/ui';
import { DateRangeFilterControls } from './date-range-filter';
import { clearedDateRange, dateRangeIsActive, type DateRangeFilter } from '../lib/date-range';

type BookingState =
  | { status: 'loading' }
  | { status: 'ready'; rows: ManagedBookingRow[] }
  | { status: 'error'; message: string };

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, on && styles.choiceOn, pressed && styles.pressed]}
    >
      <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{label}</Text>
    </Pressable>
  );
}

function line(label: string, value: string) {
  return (
    <Text key={label} style={styles.detail}>
      {label}: {value === '' ? '—' : value}
    </Text>
  );
}

async function loadMerged(windowStartDate: string | null): Promise<BookingState> {
  const [sheet, managed] = await Promise.all([loadBookings(windowStartDate), loadManagedBookings(windowStartDate)]);
  if (sheet.state === 'error' && managed.state === 'error') {
    return {
      status: 'error',
      message:
        sheet.kind === 'network' || managed.kind === 'network'
          ? 'Could not load bookings. Check your connection and try again.'
          : 'The bookings could not be shown.',
    };
  }
  return {
    status: 'ready',
    rows: mergeBookingRows(
      sheet.state === 'ready' ? sheet.rows : [],
      managed.state === 'ready' ? managed.rows : [],
    ),
  };
}

function BookingBlock({
  row,
  open,
  canEdit,
  directory,
  seminars,
  onToggle,
  onChanged,
}: {
  row: ManagedBookingRow;
  open: boolean;
  canEdit: boolean;
  directory: readonly DirectoryRow[];
  seminars: ReturnType<typeof seminarChoicesFromBookings>;
  onToggle: () => void;
  onChanged: () => Promise<void>;
}) {
  const status = bookingStatus(row);
  const statusText = status === 'showed' ? row.showCode.toUpperCase() : bookingStatusLabel(status);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [draft, setDraft] = useState<ManualBookingDraft>(emptyManualBookingDraft);
  const [convertDraft, setConvertDraft] = useState<ConvertToDealDraft>(emptyConvertDraft);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Pressable accessibilityRole="button" onPress={onToggle} style={styles.booking}>
      <View style={styles.bookingHead}>
        <Text style={styles.client}>{clientName(row) || 'No name'}</Text>
        <Text style={[styles.status, status === 'cancelled' && styles.statusCancelled, status === 'confirmed' && styles.statusConfirmed]}>
          {statusText}
        </Text>
      </View>
      <Text style={styles.detail}>
        {[row.bookingId || 'No ID', row.session, row.appointmentTime].filter((part) => part !== '').join(' · ')}
      </Text>
      <Text style={styles.detail}>
        {row.dealStatus
          ? `Deal · ${dealStatusLabel(row.dealStatus)}`
          : row.tourId
            ? row.manualRecord
              ? 'Tour · manual'
              : 'Tour'
            : 'Sheet appointment'}
      </Text>
      {open ? (
        <View>
          {line('Cell', row.cell || row.mainPhone)}
          {line('Email', row.email)}
          {line('Resort', row.resortName)}
          {line('Location', row.location)}
          {line('Caller', row.callerName)}
          {line('Team', row.team)}
          {line('Booking date', row.bookingDate)}
          {line('Conf/Cxl', row.confCxl)}
          {line('Show', row.showCode)}
          {line('Salesman', row.salesman)}
          {line('Amount', row.amount)}
          {line('POP/NQ reason', row.popNqReason)}
          {line('Notes', row.notes)}
          {message ? <Text style={styles.message}>{message}</Text> : null}
          {canEdit && !row.tourId ? (
            <Button
              title="Manage booking"
              disabled={busy}
              onPress={() => void run(async () => {
                const result = await claimManifestBooking(row.rowId);
                if (result.state !== 'ready') {
                  setMessage(result.message);
                  return;
                }
                setMessage('Booking claimed. Sync will preserve it.');
              })}
            />
          ) : null}
          {canEdit && row.tourId && !row.dealId && !editing && !converting ? (
            <View style={styles.actions}>
              <Button
                title="Edit"
                disabled={busy}
                onPress={() => {
                  setDraft(draftFromManagedBooking(row));
                  setEditing(true);
                }}
              />
              <Button
                title="Convert to written deal"
                disabled={busy}
                onPress={() => {
                  setConvertDraft(emptyConvertDraft());
                  setConverting(true);
                }}
              />
            </View>
          ) : null}
          {canEdit && row.dealId ? (
            <View style={styles.actions}>
              <Muted>Sale and rep edits use Deals correction and approval.</Muted>
              {row.dealStatus !== 'paid_in_full' ? (
                <Button
                  title="Mark Paid in Full"
                  disabled={busy}
                  onPress={() => void run(async () => {
                    const result = await setDealStatus(row.dealId!, 'paid_in_full' satisfies DealStatus);
                    setMessage(result.state === 'ready' ? 'Deal set to Paid in Full.' : 'Deal status could not be updated.');
                  })}
                />
              ) : (
                <Button
                  title="Mark Canceled"
                  disabled={busy}
                  onPress={() => void run(async () => {
                    const result = await setDealStatus(row.dealId!, 'canceled');
                    setMessage(result.state === 'ready' ? 'Deal set to Canceled.' : 'Deal status could not be updated.');
                  })}
                />
              )}
            </View>
          ) : null}
          {editing ? (
            <View style={styles.form}>
              <Text style={styles.formTitle}>Edit booking</Text>
              <TextInput style={styles.input} value={draft.bookingId} onChangeText={(bookingId) => setDraft((current) => ({ ...current, bookingId }))} placeholder="Booking ID" />
              <TextInput style={styles.input} value={draft.firstName} onChangeText={(firstName) => setDraft((current) => ({ ...current, firstName }))} placeholder="First name" />
              <TextInput style={styles.input} value={draft.lastName} onChangeText={(lastName) => setDraft((current) => ({ ...current, lastName }))} placeholder="Last name" />
              <TextInput style={styles.input} value={draft.cell} onChangeText={(cell) => setDraft((current) => ({ ...current, cell }))} placeholder="Cell" />
              <TextInput style={styles.input} value={draft.confCxl} onChangeText={(confCxl) => setDraft((current) => ({ ...current, confCxl }))} placeholder="Conf/Cxl" />
              <Muted>Attendance needs reps but does not create a written contract.</Muted>
              <View style={styles.row}>
                <Choice
                  label="Appointment"
                  on={draft.showCode === ''}
                  onPress={() => setDraft((current) => ({ ...current, showCode: '', representativeIds: [] }))}
                />
                {TOUR_SHOW_CODES.map((code) => (
                  <Choice
                    key={code}
                    label={code}
                    on={draft.showCode === code}
                    onPress={() => setDraft((current) => ({ ...current, showCode: code }))}
                  />
                ))}
              </View>
              {draft.showCode !== '' ? (
                <>
                  <View style={styles.row}>
                    {directory.slice(0, 12).map((person) => (
                      <Choice
                        key={person.employeeId}
                        label={directoryLabel(person, 'ids')}
                        on={draft.representativeIds.includes(person.employeeId)}
                        onPress={() => setDraft((current) => ({
                          ...current,
                          representativeIds: current.representativeIds.includes(person.employeeId)
                            ? removeRep(current.representativeIds, person.employeeId)
                            : addRep(current.representativeIds, person.employeeId),
                        }))}
                      />
                    ))}
                  </View>
                </>
              ) : null}
              <TextInput style={styles.input} value={draft.notes} onChangeText={(notes) => setDraft((current) => ({ ...current, notes }))} placeholder="Notes" />
              <View style={styles.actions}>
                <Button
                  title="Save"
                  disabled={busy}
                  onPress={() => void run(async () => {
                    const invalid = validateManualBookingDraft(draft);
                    if (invalid) {
                      setMessage(invalid);
                      return;
                    }
                    const result = await saveManualBooking(draft);
                    if (result.state !== 'ready') {
                      setMessage(result.message);
                      return;
                    }
                    setEditing(false);
                    setMessage(draft.showCode ? 'Attended tour updated without a written contract.' : 'Booking updated.');
                  })}
                />
                <Button title="Cancel" disabled={busy} onPress={() => setEditing(false)} />
              </View>
              {seminars.length === 0 ? <Muted>No seminars loaded for seminar changes.</Muted> : null}
            </View>
          ) : null}
          {converting && row.tourId ? (
            <View style={styles.form}>
              <Text style={styles.formTitle}>Convert to written deal (Canceled)</Text>
              <View style={styles.row}>
                {TOUR_SHOW_CODES.map((code) => (
                  <Choice
                    key={code}
                    label={code}
                    on={convertDraft.showCode === code}
                    onPress={() => setConvertDraft((current) => ({ ...current, showCode: code }))}
                  />
                ))}
              </View>
              <TextInput
                style={styles.input}
                value={convertDraft.salePrice}
                onChangeText={(salePrice) => setConvertDraft((current) => ({ ...current, salePrice }))}
                placeholder="Sale price"
                keyboardType="decimal-pad"
              />
              {convertDraft.representativeIds.map((repId) => (
                <View key={repId} style={styles.actions}>
                  <Text style={styles.detail}>{directoryLabel(directory.find((row) => row.employeeId === repId) ?? { employeeId: repId, givenName: null, familyName: null }, 'ids')}</Text>
                  <Button title="Remove" onPress={() => setConvertDraft((current) => ({ ...current, representativeIds: removeRep(current.representativeIds, repId) }))} />
                </View>
              ))}
              {convertDraft.representativeIds.length < MAX_CORRECTION_REPS ? (
                <View style={styles.row}>
                  {directory.slice(0, 12).map((person) => (
                    <Choice
                      key={person.employeeId}
                      label={directoryLabel(person, 'ids')}
                      on={convertDraft.representativeIds.includes(person.employeeId)}
                      onPress={() => setConvertDraft((current) => ({
                        ...current,
                        representativeIds: addRep(current.representativeIds, person.employeeId),
                      }))}
                    />
                  ))}
                </View>
              ) : null}
              <View style={styles.actions}>
                <Button
                  title="Create as Canceled"
                  disabled={busy}
                  onPress={() => void run(async () => {
                    const invalid = validateConvertToDealDraft(convertDraft);
                    if (invalid) {
                      setMessage(invalid);
                      return;
                    }
                    const result = await convertTourToWrittenDeal(row.tourId!, convertDraft);
                    if (result.state !== 'ready') {
                      setMessage(result.message);
                      return;
                    }
                    setConverting(false);
                    setMessage('Written deal created as Canceled.');
                  })}
                />
                <Button title="Cancel" disabled={busy} onPress={() => setConverting(false)} />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

export function BookingList() {
  const session = useEmployeeSession();
  const canEdit = session.roles.includes('admin') || session.roles.includes('support');
  const [filters, setFilters] = useState<BookingFilters>(clearedBookingFilters);
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [state, setState] = useState<BookingState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState<ManualBookingDraft>(emptyManualBookingDraft);
  const [createMessage, setCreateMessage] = useState<string | null>(null);
  const [directory, setDirectory] = useState<DirectoryRow[]>([]);
  const today = centralToday();

  useEffect(() => {
    let cancelled = false;
    const since = dateRangeIsActive(dateRange)
      ? dateRange.start
      : windowStart(filters.window, centralToday());
    void loadMerged(since).then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
    };
  }, [filters.window, dateRange]);

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    void loadEmployeeDirectory('ids').then((result) => {
      if (!cancelled && result.state === 'ready') setDirectory(result.rows);
    });
    return () => {
      cancelled = true;
    };
  }, [canEdit]);

  const rows = useMemo(() => (state.status === 'ready' ? state.rows : []), [state]);
  const choices = useMemo(() => bookingChoices(rows), [rows]);
  const seminars = useMemo(() => seminarChoicesFromBookings(rows), [rows]);
  const matched = useMemo(
    () => matchingBookings(rows, { ...filters, dateRange }, today),
    [rows, filters, dateRange, today],
  );
  const summary = useMemo(() => bookingSummary(matched), [matched]);
  const groups = useMemo(() => groupByEvent(matched), [matched]);

  function update(next: Partial<BookingFilters>) {
    if (next.window !== undefined && next.window !== filters.window) {
      setState({ status: 'loading' });
    }
    setFilters((current) => ({ ...current, ...next }));
  }

  async function refresh() {
    setRefreshing(true);
    const since = dateRangeIsActive(dateRange)
      ? dateRange.start
      : windowStart(filters.window, centralToday());
    setState(await loadMerged(since));
    setRefreshing(false);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Muted>Bookings and tours share the deals model. New written deals start Canceled.</Muted>
      <DateRangeFilterControls
        value={dateRange}
        onChange={(next) => {
          setDateRange(next);
          if (dateRangeIsActive(next)) update({ window: 'all', event: 'all' });
        }}
      />
      {canEdit ? (
        <Button
          title={creating ? 'Close new booking' : 'New booking'}
          onPress={() => {
            setCreating((current) => !current);
            setCreateDraft(emptyManualBookingDraft());
            setCreateMessage(null);
          }}
        />
      ) : null}
      {creating ? (
        <View style={styles.form}>
          <Text style={styles.formTitle}>New booking</Text>
          <View style={styles.row}>
            {seminars.map((item) => (
              <Choice
                key={`${item.spreadsheetId}:${item.sheetId}`}
                label={item.eventName}
                on={createDraft.spreadsheetId === item.spreadsheetId && createDraft.sheetId === String(item.sheetId)}
                onPress={() => setCreateDraft((current) => ({
                  ...current,
                  spreadsheetId: item.spreadsheetId,
                  sheetId: String(item.sheetId),
                  eventName: item.eventName,
                  showId: item.showId,
                }))}
              />
            ))}
          </View>
          <TextInput style={styles.input} value={createDraft.bookingId} onChangeText={(bookingId) => setCreateDraft((current) => ({ ...current, bookingId }))} placeholder="Booking ID" />
          <TextInput style={styles.input} value={createDraft.firstName} onChangeText={(firstName) => setCreateDraft((current) => ({ ...current, firstName }))} placeholder="First name" />
          <TextInput style={styles.input} value={createDraft.lastName} onChangeText={(lastName) => setCreateDraft((current) => ({ ...current, lastName }))} placeholder="Last name" />
          <TextInput style={styles.input} value={createDraft.cell} onChangeText={(cell) => setCreateDraft((current) => ({ ...current, cell }))} placeholder="Cell" />
          <TextInput style={styles.input} value={createDraft.confCxl} onChangeText={(confCxl) => setCreateDraft((current) => ({ ...current, confCxl }))} placeholder="Conf/Cxl" />
          <Muted>YES / POP / NQ marks attended without a written contract.</Muted>
          <View style={styles.row}>
            <Choice
              label="Appointment"
              on={createDraft.showCode === ''}
              onPress={() => setCreateDraft((current) => ({ ...current, showCode: '', representativeIds: [] }))}
            />
            {TOUR_SHOW_CODES.map((code) => (
              <Choice
                key={code}
                label={code}
                on={createDraft.showCode === code}
                onPress={() => setCreateDraft((current) => ({ ...current, showCode: code }))}
              />
            ))}
          </View>
          {createDraft.showCode !== '' ? (
            <View style={styles.row}>
              {directory.slice(0, 12).map((person) => (
                <Choice
                  key={person.employeeId}
                  label={directoryLabel(person, 'ids')}
                  on={createDraft.representativeIds.includes(person.employeeId)}
                  onPress={() => setCreateDraft((current) => ({
                    ...current,
                    representativeIds: current.representativeIds.includes(person.employeeId)
                      ? removeRep(current.representativeIds, person.employeeId)
                      : addRep(current.representativeIds, person.employeeId),
                  }))}
                />
              ))}
            </View>
          ) : null}
          {createMessage ? <Text style={styles.message}>{createMessage}</Text> : null}
          <Button
            title="Save booking"
            onPress={() => void (async () => {
              const invalid = validateManualBookingDraft(createDraft);
              if (invalid) {
                setCreateMessage(invalid);
                return;
              }
              const result = await saveManualBooking(createDraft);
              if (result.state !== 'ready') {
                setCreateMessage(result.message);
                return;
              }
              setCreating(false);
              await refresh();
            })()}
          />
        </View>
      ) : null}
      <TextInput
        accessibilityLabel="Search bookings"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(query) => update({ query })}
        placeholder="Booking ID, client, phone, resort"
        style={styles.search}
        value={filters.query}
      />
      <View style={styles.row}>
        {BOOKING_WINDOWS.map((item) => (
          <Choice key={item.value} label={item.label} on={filters.window === item.value} onPress={() => update({ window: item.value, event: 'all' })} />
        ))}
      </View>
      <View style={styles.row}>
        {BOOKING_STATUSES.map((item) => (
          <Choice key={item.value} label={item.label} on={filters.status === item.value} onPress={() => update({ status: item.value })} />
        ))}
      </View>
      {choices.reps.length > 0 ? (
        <View style={styles.row}>
          <Choice label="All reps" on={filters.rep === 'all'} onPress={() => update({ rep: 'all' })} />
          {choices.reps.map((rep) => (
            <Choice key={rep} label={rep} on={filters.rep === rep} onPress={() => update({ rep })} />
          ))}
        </View>
      ) : null}

      {state.status === 'loading' ? <ActivityIndicator style={styles.spinner} /> : null}
      {state.status === 'error' ? (
        <Text accessibilityRole="alert" style={styles.message}>{state.message}</Text>
      ) : null}

      {state.status === 'ready' ? (
        <>
          <Text style={styles.summary}>
            {summary.total} bookings · {summary.events} events · {summary.confirmed} confirmed · {summary.unconfirmed} not
            confirmed · {summary.cancelled} cancelled · {summary.showed} showed
          </Text>
          {summary.latestSync ? (
            <Text style={styles.updated}>Updated {new Date(summary.latestSync).toLocaleString()}</Text>
          ) : null}
          {groups.length === 0 ? <Text style={styles.message}>No bookings match these filters.</Text> : null}
          {groups.map((group) => (
            <View key={group.key} style={styles.event}>
              <Text style={styles.eventTitle}>
                {group.first.eventName} · {group.first.manifest || group.first.rep}
              </Text>
              <Text style={styles.eventSub}>
                {[eventDates(group.first), group.first.city, `${group.rows.length} bookings`].filter((part) => part !== '').join(' · ')}
              </Text>
              {group.rows.map((row) => (
                <BookingBlock
                  key={row.rowId}
                  row={row as ManagedBookingRow}
                  open={openId === row.rowId}
                  canEdit={canEdit}
                  directory={directory}
                  seminars={seminars}
                  onToggle={() => setOpenId((current) => (current === row.rowId ? null : row.rowId))}
                  onChanged={refresh}
                />
              ))}
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: {
    padding: 24,
  },
  search: {
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 12,
    marginTop: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  actions: {
    gap: 8,
    marginTop: 8,
  },
  form: {
    borderColor: '#ddd',
    borderWidth: 1,
    gap: 8,
    marginTop: 12,
    padding: 12,
  },
  formTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    fontSize: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  choice: {
    borderColor: '#999',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  choiceOn: {
    backgroundColor: '#111',
    borderColor: '#111',
  },
  choiceText: {
    fontSize: 14,
  },
  choiceTextOn: {
    color: '#fff',
  },
  pressed: {
    opacity: 0.7,
  },
  spinner: {
    marginTop: 24,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  summary: {
    fontSize: 15,
    marginTop: 8,
  },
  updated: {
    color: '#555',
    fontSize: 13,
    marginTop: 4,
  },
  event: {
    borderTopWidth: 2,
    marginTop: 20,
    paddingTop: 10,
  },
  eventTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  eventSub: {
    color: '#555',
    fontSize: 14,
    marginTop: 2,
  },
  booking: {
    borderTopColor: '#ddd',
    borderTopWidth: 1,
    marginTop: 10,
    paddingTop: 8,
  },
  bookingHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  client: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  status: {
    color: '#8a5a00',
    fontSize: 14,
    marginLeft: 8,
  },
  statusConfirmed: {
    color: '#067647',
  },
  statusCancelled: {
    color: '#b42318',
  },
  detail: {
    fontSize: 15,
    marginTop: 3,
  },
});
