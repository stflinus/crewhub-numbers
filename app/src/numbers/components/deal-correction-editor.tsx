import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  correctionApprovalLabel,
  equalSaleShares,
  formatUsdCents,
  MAX_BOOKING_ID_LENGTH,
  normalizeBookingIdInput,
  salePriceInputCents,
  splitPercentLabel,
  TOUR_SHOW_CODES,
  validateDealCorrectionDraft,
  type DealCorrectionDraft,
} from '../lib/deal-corrections';
import {
  addRep,
  directoryLabel,
  draftDiffersFromDeal,
  draftFromDeal,
  formatSalePriceInput,
  MAX_CORRECTION_REPS,
  reasonChoices,
  removeRep,
  repLabel,
  replaceRep,
} from '../lib/deal-correction-form';
import {
  finalApproveDealCorrection,
  firstApproveDealCorrection,
  loadDealTourReasonOptions,
  saveDealOfficeCorrection,
} from '../lib/load-deal-corrections';
import { loadEmployeeDirectory } from '../lib/employee-directory';
import { filterDirectoryRows, type DirectoryRow } from '../lib/parse-employee-directory';
import type { DealRow } from '../lib/parse-deals';

function failureText(kind: 'network' | 'unavailable', message: string): string {
  return kind === 'network' ? 'Could not reach the server. Check your connection and try again.' : message;
}

/** Office correction editor for the all-deals screen. Support and admin only. */
export function DealCorrectionEditor({
  deal,
  view,
  isFinalApprover,
  onChanged,
}: {
  deal: DealRow;
  view: 'ids' | 'names';
  isFinalApprover: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DealCorrectionDraft>(() => draftFromDeal(deal));
  const [reasons, setReasons] = useState<string[]>([]);
  const [directory, setDirectory] = useState<DirectoryRow[]>([]);
  const [choicesLoaded, setChoicesLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [repQuery, setRepQuery] = useState('');
  const [replacing, setReplacing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [errorText, setErrorText] = useState('');
  const dealKey = [
    deal.dealId,
    deal.bookingId,
    deal.showCode,
    deal.popNqReason ?? '',
    deal.salePrice,
    deal.assignees.map((rep) => rep.employeeId).join(','),
    deal.correctionStatus ?? '',
  ].join('|');
  const [syncedKey, setSyncedKey] = useState(dealKey);

  if (syncedKey !== dealKey) {
    setSyncedKey(dealKey);
    setDraft(draftFromDeal(deal));
    setReplacing(null);
    setRepQuery('');
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all([loadDealTourReasonOptions(), loadEmployeeDirectory(view)]).then(([options, people]) => {
      if (cancelled) return;
      setChoicesLoaded(true);
      if (options.state === 'ready') setReasons(options.reasons);
      if (people.state === 'ready') setDirectory(people.rows);
      setLoadError(
        options.state === 'error' || people.state === 'error'
          ? 'Reason choices or the employee list could not be loaded.'
          : '',
      );
    });
    return () => {
      cancelled = true;
    };
  }, [open, view]);

  const manifestSale = salePriceInputCents(deal.manifestSalePrice ?? deal.salePrice);
  const adjustedCents = salePriceInputCents(draft.salePrice);
  const repCount = draft.representativeIds.length;
  const shares =
    adjustedCents !== null && repCount >= 1 && repCount <= MAX_CORRECTION_REPS ? equalSaleShares(adjustedCents, repCount) : [];
  const choices = reasonChoices(reasons, draft.popNqReason);
  const validation = validateDealCorrectionDraft(draft);
  const changed = draftDiffersFromDeal(draft, deal);
  const matches =
    repQuery.trim() === ''
      ? []
      : filterDirectoryRows(directory, repQuery, view)
          .filter((row) => replacing !== null || !draft.representativeIds.includes(row.employeeId))
          .slice(0, 8);
  const unmatched = deal.assignees.filter((rep) => rep.employeeId === '').length;

  function update(next: Partial<DealCorrectionDraft>) {
    setDraft((current) => ({ ...current, ...next }));
    setMessage('');
    setErrorText('');
  }

  function pickRep(employeeId: string) {
    if (replacing !== null) {
      update({ representativeIds: replaceRep(draft.representativeIds, replacing, employeeId) });
      setReplacing(null);
    } else {
      update({ representativeIds: addRep(draft.representativeIds, employeeId) });
    }
    setRepQuery('');
  }

  function cancel() {
    setDraft(draftFromDeal(deal));
    setReplacing(null);
    setRepQuery('');
    setMessage('');
    setErrorText('');
  }

  async function save() {
    if (busy || validation !== null) return;
    setBusy(true);
    setMessage('');
    setErrorText('');
    const result = await saveDealOfficeCorrection(deal.dealId, draft);
    setBusy(false);
    if (result.state === 'error') {
      setErrorText(failureText(result.kind, result.message));
      return;
    }
    setMessage('Saved. Waiting for approval.');
    onChanged();
  }

  async function approve(kind: 'first' | 'final') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setErrorText('');
    const result = kind === 'first' ? await firstApproveDealCorrection(deal.dealId) : await finalApproveDealCorrection(deal.dealId);
    setBusy(false);
    if (result.state === 'error') {
      setErrorText(failureText(result.kind, result.message));
      return;
    }
    setMessage(
      kind === 'first'
        ? 'First approval saved. The assigned team lead has been notified.'
        : 'Final approval saved.',
    );
    onChanged();
  }

  return (
    <View style={styles.box}>
      <Text style={styles.heading}>Office correction</Text>
      <Text style={styles.detail}>{correctionApprovalLabel(deal.correctionStatus)}</Text>
      {deal.correctionChangeReason ? <Text style={styles.detail}>Last change reason: {deal.correctionChangeReason}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        style={styles.button}
      >
        <Text>{open ? 'Hide editor' : 'Edit office correction'}</Text>
      </Pressable>
      {deal.correctionStatus === 'pending_reapproval' ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void approve('first')} style={styles.button}>
          <Text>First approve</Text>
        </Pressable>
      ) : null}
      {deal.correctionStatus === 'first_approved' ? (
        <Text style={styles.detail}>Waiting for team lead review. Auto-approves after 24 hours if there is no response.</Text>
      ) : null}
      {deal.correctionStatus === 'team_lead_approved' && isFinalApprover ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void approve('final')} style={styles.button}>
          <Text>Final approve</Text>
        </Pressable>
      ) : null}
      {open ? (
        <View>
          {!choicesLoaded ? <ActivityIndicator /> : null}
          {loadError !== '' ? <Text accessibilityRole="alert" style={styles.detail}>{loadError}</Text> : null}

          <Text style={styles.label}>Booking / client ID</Text>
          <TextInput
            accessibilityLabel="Booking ID"
            autoCapitalize="none"
            maxLength={MAX_BOOKING_ID_LENGTH}
            onBlur={() => update({ bookingId: normalizeBookingIdInput(draft.bookingId) })}
            onChangeText={(bookingId) => update({ bookingId })}
            placeholder="Blank until corrected"
            style={styles.input}
            value={draft.bookingId}
          />
          <Text style={styles.detail}>Blank is allowed until corrected. Non-blank IDs must be unique.</Text>

          <Text style={styles.label}>Tour classification</Text>
          <View style={styles.row}>
            {TOUR_SHOW_CODES.map((code) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: draft.showCode === code }}
                key={code}
                onPress={() => update({ showCode: code })}
                style={[styles.button, draft.showCode === code && styles.on]}
              >
                <Text>{code}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Associated reason</Text>
          <View style={styles.row}>
            {choices.map((reason) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: draft.popNqReason === reason }}
                key={reason === '' ? 'blank' : reason}
                onPress={() => update({ popNqReason: reason })}
                style={[styles.button, draft.popNqReason === reason && styles.on]}
              >
                <Text>{reason === '' ? 'No reason' : reason}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Sale price</Text>
          <TextInput
            accessibilityLabel="Sale price"
            keyboardType="decimal-pad"
            onBlur={() => update({ salePrice: formatSalePriceInput(draft.salePrice) })}
            onChangeText={(salePrice) => update({ salePrice })}
            style={styles.input}
            value={draft.salePrice}
          />
          <Text style={styles.detail}>
            Original manifest sale: {manifestSale === null ? '—' : formatUsdCents(manifestSale)}. Adjusted sale:{' '}
            {adjustedCents === null ? '—' : formatUsdCents(adjustedCents)}.
          </Text>

          <Text style={styles.label}>Sales representatives ({repCount} of {MAX_CORRECTION_REPS})</Text>
          {unmatched > 0 ? (
            <Text style={styles.detail}>
              {unmatched} source rep{unmatched === 1 ? ' is' : 's are'} not matched to an employee and will be dropped on save unless replaced.
            </Text>
          ) : null}
          {repCount === 0 ? <Text style={styles.detail}>No representative assigned.</Text> : null}
          {draft.representativeIds.map((employeeId, index) => {
            const share = shares[index];
            return (
              <View key={employeeId} style={styles.repRow}>
                <Text style={styles.detail}>
                  {repLabel(employeeId, directory, view)}
                  {share === undefined ? '' : ` — ${splitPercentLabel(repCount)} (${formatUsdCents(share)})`}
                </Text>
                <View style={styles.row}>
                  <Pressable accessibilityRole="button" onPress={() => setReplacing(employeeId)} style={styles.button}>
                    <Text>Replace</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => update({ representativeIds: removeRep(draft.representativeIds, employeeId) })}
                    style={styles.button}
                  >
                    <Text>Remove</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
          {replacing !== null ? (
            <View>
              <Text style={styles.detail}>Choose a replacement for {repLabel(replacing, directory, view)}.</Text>
              <Pressable accessibilityRole="button" onPress={() => setReplacing(null)} style={styles.button}>
                <Text>Cancel replace</Text>
              </Pressable>
            </View>
          ) : null}
          {replacing !== null || repCount < MAX_CORRECTION_REPS ? (
            <>
              <TextInput
                accessibilityLabel="Search employees"
                autoCapitalize="none"
                onChangeText={setRepQuery}
                placeholder={view === 'names' ? 'Employee id or name' : 'Employee id'}
                style={styles.input}
                value={repQuery}
              />
              {repQuery.trim() !== '' && matches.length === 0 ? <Text style={styles.detail}>No employees match.</Text> : null}
              {matches.map((row) => (
                <Pressable accessibilityRole="button" key={row.employeeId} onPress={() => pickRep(row.employeeId)} style={styles.button}>
                  <Text>{directoryLabel(row, view)}</Text>
                </Pressable>
              ))}
            </>
          ) : (
            <Text style={styles.detail}>Four representatives is the limit. Remove one to add another.</Text>
          )}

          <Text style={styles.label}>Change reason (required)</Text>
          <TextInput
            accessibilityLabel="Change reason"
            maxLength={500}
            multiline
            onChangeText={(changeReason) => update({ changeReason })}
            style={styles.input}
            value={draft.changeReason}
          />
          {validation !== null && changed ? <Text style={styles.detail}>{validation}</Text> : null}
          {errorText !== '' ? <Text accessibilityRole="alert" style={styles.detail}>{errorText}</Text> : null}
          {message !== '' ? <Text style={styles.detail}>{message}</Text> : null}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || !changed || validation !== null }}
              disabled={busy || !changed || validation !== null}
              onPress={() => void save()}
              style={styles.button}
            >
              <Text>{busy ? 'Saving…' : 'Save correction'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={cancel} style={styles.button}>
              <Text>Cancel</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    marginTop: 12,
  },
  heading: {
    fontSize: 16,
    fontWeight: '600',
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: 12,
  },
  detail: {
    fontSize: 16,
    marginTop: 4,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  repRow: {
    marginTop: 4,
  },
  button: {
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  on: {
    borderColor: '#111',
    borderWidth: 2,
  },
  input: {
    borderWidth: 1,
    fontSize: 16,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
});
