import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { payPreparationNote } from '../lib/access';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadManifestPotential } from '../lib/load-manifest-potential';
import { loadManifestPreview } from '../lib/load-manifest-preview';
import { formatCommissionCents, formatCommissionRate } from '../lib/parse-commission';
import type { ManifestPotential } from '../lib/parse-manifest-potential';
import {
  buildPayRecords,
  namePotentialTotals,
  writtenManifestDeals,
  type PayRecordLine,
  type PeriodPayment,
} from '../lib/pay-record-preview';
import { formatPotentialWeek } from '../lib/potential-weeks';
import { setManifestPayInputs } from '../lib/set-manifest-pay-inputs';
import { MANIFEST_SPREADSHEET_ID } from '../supabase/functions/_shared/manifest-source';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; records: PayRecordLine[] }
  | { status: 'error'; message: string };

type Draft = {
  paidOff: string;
  mortgaged: string;
  card: boolean | null;
  overnight: boolean | null;
  clearance: boolean | null;
};

function draftFrom(quote: ManifestPotential | null): Draft {
  return {
    paidOff: quote ? String(quote.paidOffCount) : '',
    mortgaged: quote ? String(quote.mortgagedCount) : '',
    card: quote?.creditCardPreauthorization ?? null,
    overnight: quote?.checkOvernightedBeforeFriday ?? null,
    clearance: quote?.rescissionCleared ?? null,
  };
}

function wholeCount(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function flagLabel(value: boolean | null): string {
  if (value === null) {
    return 'Not entered';
  }
  return value ? 'Yes' : 'No';
}

function BonusCheckbox({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean | null;
  disabled: boolean;
  onChange: (next: boolean | null) => void;
}) {
  const status = value === true ? 'Yes' : value === false ? 'No' : 'Not entered';
  return (
    <View style={styles.flag}>
      <Text style={styles.detail}>
        {label}: {status}
      </Text>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: value === true, disabled }}
        disabled={disabled}
        onPress={() => onChange(value === true ? null : true)}
        style={styles.choice}
      >
        <Text>{value === true ? 'Checked' : 'Unchecked'}</Text>
      </Pressable>
      {value === false ? (
        <Pressable accessibilityRole="button" disabled={disabled} onPress={() => onChange(null)} style={styles.choice}>
          <Text>Clear answer</Text>
        </Pressable>
      ) : (
        <Pressable accessibilityRole="button" disabled={disabled} onPress={() => onChange(false)} style={styles.choice}>
          <Text>Confirm no</Text>
        </Pressable>
      )}
    </View>
  );
}

function FlagChoice({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean | null;
  disabled: boolean;
  onChange: (next: boolean | null) => void;
}) {
  const choices: { id: string; value: boolean | null; label: string }[] = [
    { id: 'unset', value: null, label: 'Not entered' },
    { id: 'yes', value: true, label: 'Yes' },
    { id: 'no', value: false, label: 'No' },
  ];
  return (
    <View style={styles.flag}>
      <Text style={styles.detail}>{label}</Text>
      <View style={styles.choices}>
        {choices.map((choice) => {
          const selected = choice.value === value;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected, disabled }}
              disabled={disabled || selected}
              key={choice.id}
              onPress={() => onChange(choice.value)}
              style={[styles.choice, selected && styles.selected]}
            >
              <Text>{choice.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function CommissionReviewList() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [payments, setPayments] = useState<PeriodPayment[]>([]);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);

  function applyRecords(records: PayRecordLine[], notice: string) {
    const next: Record<string, Draft> = {};
    for (const record of records) {
      next[record.key] = draftFrom(record.quote);
    }
    setDrafts(next);
    setMessage(notice);
    setState({ status: 'ready', records });
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadManifestPreview(), loadManifestPotential(), loadPaymentConfirmations()]).then(([preview, stored, confirmations]) => {
      if (cancelled) {
        return;
      }
      if (preview.state === 'error') {
        setState({
          status: 'error',
          message:
            preview.kind === 'network'
              ? 'Could not load the manifest shows. Check your connection and try again.'
              : 'The verified shows could not be shown.',
        });
        return;
      }
      const deals = writtenManifestDeals(preview.preview.shows);
      const quotes = stored.state === 'ready' ? stored.rows : [];
      if (confirmations.state === 'ready') {
        setPayments(confirmations.rows.map((row) => ({
          sheetId: row.sheetId,
          bookingId: row.bookingId,
          status: row.status,
          paidAt: row.paidAt,
        })));
        setPaymentMessage(null);
      } else {
        setPayments([]);
        setPaymentMessage(
          confirmations.kind === 'network'
            ? 'Payment confirmations could not be loaded. Commission period totals leave out every contract until they load.'
            : 'Payment confirmations are unavailable. Commission period totals leave out every contract until they load.',
        );
      }
      applyRecords(
        buildPayRecords(deals, quotes, stored.state === 'ready'),
        stored.state === 'error'
          ? 'Stored commission could not be loaded. Pay entry stays blocked.'
          : '',
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(record: PayRecordLine) {
    const draft = drafts[record.key];
    if (!draft || !record.canEnterPay || savingId !== null) {
      return;
    }
    setSavingId(record.key);
    setMessage('');
    const paidOff = wholeCount(draft.paidOff);
    const mortgaged = wholeCount(draft.mortgaged);
    if (paidOff === null || mortgaged === null) {
      setSavingId(null);
      setMessage('Enter paid-off and mortgaged deed counts as whole numbers, zero or greater.');
      return;
    }
    const result = await setManifestPayInputs({
      spreadsheetId: MANIFEST_SPREADSHEET_ID,
      sheetId: record.deal.sheetId,
      showName: record.deal.showName,
      bookingId: record.deal.bookingId,
      paidOffCount: paidOff,
      mortgagedCount: mortgaged,
      creditCardPreauthorization: draft.card,
      checkOvernightedBeforeFriday: draft.overnight,
      rescissionCleared: draft.clearance,
    });
    if (result.state === 'error') {
      setSavingId(null);
      setMessage(
        result.kind === 'network'
          ? 'Could not save pay inputs. Check your connection and try again.'
          : 'The pay inputs could not be saved.',
      );
      return;
    }
    const [preview, reloaded] = await Promise.all([loadManifestPreview(), loadManifestPotential()]);
    setSavingId(null);
    if (preview.state === 'error' || reloaded.state === 'error') {
      setMessage('The pay inputs were saved, and the review could not be reloaded.');
      return;
    }
    applyRecords(buildPayRecords(writtenManifestDeals(preview.preview.shows), reloaded.rows, true), '');
  }

  if (state.status === 'loading') {
    return (
      <View style={styles.container}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading commission review…</Text>
      </View>
    );
  }
  if (state.status === 'error') {
    return (
      <View style={styles.container}>
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.list}>
      <Text style={styles.note}>{payPreparationNote}</Text>
      <Text style={styles.detail}>
        Written deals are the verified manifest shows. A salesman name is not an account, and a report sale is not pay eligibility.
      </Text>
      <Text style={styles.detail}>
        A contract counts in this period only when it is marked Paid in Full by Friday 5:00 PM Central. A later mark stays out of that period and is not assigned to a later period.
      </Text>
      {paymentMessage ? <Text style={styles.detail}>{paymentMessage}</Text> : null}
      {namePotentialTotals(state.records, payments).map((total) => (
        <View key={total.key} style={styles.deal}>
          <Text style={styles.show}>{total.name}</Text>
          <Text style={styles.detail}>{total.label}</Text>
          <Text style={styles.detail}>
            Potential total:{' '}
            {total.potentialCents === null ? 'unavailable' : formatCommissionCents(total.potentialCents)}
          </Text>
          <Text style={styles.detail}>Approved pay: no</Text>
          {total.excluded.map((item) => (
            <Text key={`${total.key}:${item.bookingId}`} style={styles.detail}>
              Excluded from this total: Booking ID {item.bookingId}. {item.explanation}
            </Text>
          ))}
        </View>
      ))}
      {message !== '' ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {message}
        </Text>
      ) : null}
      {state.records.length === 0 ? (
        <Text style={styles.message}>No written deals were in the verified shows.</Text>
      ) : (
        state.records.map((record) => {
          if (!record.canEnterPay) {
            return (
              <View key={record.key} style={styles.deal}>
                <Text style={styles.show}>{record.deal.showName}</Text>
                <Text style={styles.booking}>Booking ID {record.deal.bookingId}</Text>
                <Text style={styles.detail}>
                  Salesman: {record.deal.salesman === '' ? 'Not named' : record.deal.salesman}
                </Text>
                <Text style={styles.detail}>Category: {record.deal.category}</Text>
                <Text style={styles.detail}>Sale amount: {formatCommissionCents(record.deal.saleCents)}</Text>
                <Text style={styles.detail}>This booking is ambiguous. Pay cannot be assigned or approved.</Text>
                <Text style={styles.detail}>Not eligible for approval</Text>
                <Text style={styles.detail}>Approved pay: no</Text>
              </View>
            );
          }
          const quote = record.quote;
          const draft = drafts[record.key] ?? draftFrom(quote);
          const shares =
            quote === null || quote.shareCents === null
              ? (quote?.explanation ?? 'Potential commission is not calculated yet.')
              : quote.participantNames
                  .map((name, index) => {
                    const linked = quote.linkedEmployeeIds[index];
                    const amount = formatCommissionCents(quote.shareCents?.[index] ?? 0);
                    return linked ? `${name} (${linked}) ${amount}` : `${name} ${amount}`;
                  })
                  .join(', ');
          return (
            <View key={record.key} style={styles.deal}>
              <Text style={styles.show}>{record.deal.showName}</Text>
              <Text style={styles.booking}>Booking ID {record.deal.bookingId}</Text>
              <Text style={styles.detail}>
                Salesman: {record.deal.salesman === '' ? 'Not named' : record.deal.salesman}
              </Text>
              <Text style={styles.detail}>Category: {record.deal.category}</Text>
              <Text style={styles.detail}>
                {quote?.weekStart && quote.weekEnd
                  ? `Show week: ${formatPotentialWeek(quote.weekStart, quote.weekEnd)}`
                  : 'Week not assigned'}
              </Text>
              <Text style={styles.detail}>Sale amount: {formatCommissionCents(record.deal.saleCents)}</Text>
              <Text style={styles.detail}>Paid-off deeds</Text>
              <TextInput
                accessibilityLabel="Paid-off deeds"
                editable={savingId === null}
                keyboardType="number-pad"
                onChangeText={(paidOff) =>
                  setDrafts((current) => {
                    const latest = current[record.key] ?? draft;
                    return { ...current, [record.key]: { ...latest, paidOff } };
                  })
                }
                placeholder="Not entered"
                style={styles.input}
                value={draft.paidOff}
              />
              <Text style={styles.detail}>Mortgaged deeds</Text>
              <TextInput
                accessibilityLabel="Mortgaged deeds"
                editable={savingId === null}
                keyboardType="number-pad"
                onChangeText={(mortgaged) =>
                  setDrafts((current) => {
                    const latest = current[record.key] ?? draft;
                    return { ...current, [record.key]: { ...latest, mortgaged } };
                  })
                }
                placeholder="Not entered"
                style={styles.input}
                value={draft.mortgaged}
              />
              <Text style={styles.section}>Payment bonuses</Text>
              <BonusCheckbox
                disabled={savingId !== null}
                label="Credit-card preauthorization"
                onChange={(card) =>
                  setDrafts((current) => {
                    const latest = current[record.key] ?? draft;
                    return { ...current, [record.key]: { ...latest, card } };
                  })
                }
                value={draft.card}
              />
              <BonusCheckbox
                disabled={savingId !== null}
                label="Check overnighted before Friday"
                onChange={(overnight) =>
                  setDrafts((current) => {
                    const latest = current[record.key] ?? draft;
                    return { ...current, [record.key]: { ...latest, overnight } };
                  })
                }
                value={draft.overnight}
              />
              <Text style={styles.section}>Rescission clearance</Text>
              <FlagChoice
                disabled={savingId !== null}
                label={flagLabel(draft.clearance)}
                onChange={(clearance) =>
                  setDrafts((current) => {
                    const latest = current[record.key] ?? draft;
                    return { ...current, [record.key]: { ...latest, clearance } };
                  })
                }
                value={draft.clearance}
              />
              <Pressable
                accessibilityRole="button"
                disabled={savingId !== null}
                onPress={() => {
                  void save(record);
                }}
                style={styles.choice}
              >
                <Text>{savingId === record.key ? 'Saving…' : 'Save pay inputs'}</Text>
              </Pressable>
              <Text style={styles.detail}>
                PAC: {quote?.pacCents == null ? 'Not entered' : formatCommissionCents(quote.pacCents)}
              </Text>
              <Text style={styles.detail}>
                Amount after PAC: {quote?.netCents == null ? '—' : formatCommissionCents(quote.netCents)}
              </Text>
              <Text style={styles.detail}>
                Rate: {quote?.rateBasisPoints == null ? '—' : formatCommissionRate(quote.rateBasisPoints)}
              </Text>
              <Text style={styles.detail}>
                Full commission:{' '}
                {quote?.commissionCents == null ? (quote?.explanation ?? 'Not entered') : formatCommissionCents(quote.commissionCents)}
              </Text>
              <Text style={styles.detail}>Potential shares: {shares}</Text>
              <Text style={styles.detail}>
                {quote?.approvalEligibility === 'eligible' ? 'Eligible for approval' : 'Not eligible for approval'}
              </Text>
              <Text style={styles.detail}>Approved pay: no</Text>
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 24,
  },
  list: {
    padding: 24,
  },
  note: {
    fontSize: 15,
    marginBottom: 16,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
  },
  deal: {
    borderTopWidth: 1,
    marginTop: 16,
    paddingTop: 12,
  },
  show: {
    fontSize: 18,
    fontWeight: '600',
  },
  booking: {
    fontSize: 16,
    marginTop: 4,
  },
  detail: {
    fontSize: 15,
    marginTop: 4,
  },
  section: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: 12,
  },
  input: {
    borderWidth: 1,
    fontSize: 16,
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  flag: {
    marginTop: 8,
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  choice: {
    borderWidth: 1,
    marginRight: 8,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  selected: {
    borderWidth: 2,
  },
});
