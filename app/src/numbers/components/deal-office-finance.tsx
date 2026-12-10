import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { pacCentsFromDeeds } from '../lib/deal-office-finance';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import { setDealOfficeFinance } from '../lib/set-deal-office-finance';
import { formatCents } from '../lib/show-report';

function parseMoney(value: string): number | null | 'invalid' {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  if (!/^\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?$/.test(trimmed)) {
    return 'invalid';
  }
  const normalized = trimmed.replace(/^\$/, '').replace(/,/g, '');
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0) {
    return 'invalid';
  }
  return amount;
}

function parseCount(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) {
    return null;
  }
  return Number(value.trim());
}

export function DealOfficeFinanceEditor({
  dealId,
  onChanged,
}: {
  dealId: string;
  onChanged?: () => void;
}) {
  const [collected, setCollected] = useState('');
  const [method, setMethod] = useState('');
  const [paidOff, setPaidOff] = useState('0');
  const [mortgaged, setMortgaged] = useState('0');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadDealOfficeFinance().then((result) => {
      if (cancelled || result.state !== 'ready') {
        return;
      }
      const row = result.rows.find((item) => item.dealId === dealId);
      if (!row) {
        setLoaded(true);
        return;
      }
      setCollected(
        row.amountCollectedCents === null ? '' : (row.amountCollectedCents / 100).toFixed(2),
      );
      setMethod(row.paymentMethod ?? '');
      setPaidOff(String(row.paidOffCount));
      setMortgaged(String(row.mortgagedCount));
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [dealId]);

  const paidOffCount = parseCount(paidOff) ?? 0;
  const mortgagedCount = parseCount(mortgaged) ?? 0;
  const pacPreview = pacCentsFromDeeds(
    parseCount(paidOff) === null ? 0 : paidOffCount,
    parseCount(mortgaged) === null ? 0 : mortgagedCount,
  );

  async function save() {
    if (saving) {
      return;
    }
    const amount = parseMoney(collected);
    if (amount === 'invalid') {
      setMessage('Enter amount collected as dollars, or leave it blank.');
      return;
    }
    if (parseCount(paidOff) === null || parseCount(mortgaged) === null) {
      setMessage('Enter deed counts as whole numbers, zero or greater.');
      return;
    }
    setSaving(true);
    setMessage('');
    const result = await setDealOfficeFinance(
      dealId,
      amount,
      method.trim() === '' ? null : method.trim(),
      paidOffCount,
      mortgagedCount,
    );
    setSaving(false);
    if (result.state === 'error') {
      setMessage(
        result.kind === 'network'
          ? 'Could not save. Check your connection and try again.'
          : 'The finance fields could not be saved.',
      );
      return;
    }
    setMessage('Saved.');
    onChanged?.();
  }

  if (!loaded) {
    return null;
  }

  return (
    <View style={styles.block}>
      <Text style={styles.label}>Office finance</Text>
      <Text style={styles.hint}>Provisional. Separate from written sales and confirmed paid sales.</Text>
      <Text style={styles.fieldLabel}>Amount collected</Text>
      <TextInput
        accessibilityLabel="Amount collected"
        keyboardType="decimal-pad"
        onChangeText={setCollected}
        placeholder="—"
        style={styles.input}
        value={collected}
      />
      <Text style={styles.fieldLabel}>Payment method</Text>
      <TextInput
        accessibilityLabel="Payment method"
        onChangeText={setMethod}
        placeholder="—"
        style={styles.input}
        value={method}
      />
      <Text style={styles.fieldLabel}>Paid-off deeds</Text>
      <TextInput
        accessibilityLabel="Paid-off deed count"
        keyboardType="number-pad"
        onChangeText={setPaidOff}
        style={styles.input}
        value={paidOff}
      />
      <Text style={styles.fieldLabel}>Loan deeds</Text>
      <TextInput
        accessibilityLabel="Loan deed count"
        keyboardType="number-pad"
        onChangeText={setMortgaged}
        style={styles.input}
        value={mortgaged}
      />
      <Text style={styles.hint}>PAC: {formatCents(pacPreview)}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={() => void save()}
        style={styles.button}
      >
        <Text style={styles.buttonLabel}>{saving ? 'Saving…' : 'Save finance'}</Text>
      </Pressable>
      {message !== '' ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginTop: 12,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
  },
  hint: {
    fontSize: 13,
    marginTop: 4,
  },
  fieldLabel: {
    fontSize: 14,
    marginTop: 8,
  },
  input: {
    borderColor: '#666',
    borderRadius: 6,
    borderWidth: 1,
    fontSize: 16,
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  button: {
    alignSelf: 'flex-start',
    borderColor: '#163',
    borderRadius: 6,
    borderWidth: 1,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  buttonLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  message: {
    fontSize: 14,
    marginTop: 8,
  },
});
