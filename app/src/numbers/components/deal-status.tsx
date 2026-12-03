import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { setDealStatus } from '../lib/set-deal-status';
import { dealStatusLabel, type DealStatus } from '../lib/parse-deals';

const choices: readonly DealStatus[] = ['pending', 'paid_in_full', 'canceled'];

function statusMessage(kind: 'network' | 'unavailable'): string {
  if (kind === 'network') {
    return 'Could not update the deal status. Check your connection and try again.';
  }
  return 'The deal status could not be saved.';
}

export function DealStatusControl({
  dealId,
  status,
  onChanged,
}: {
  dealId: string;
  status: DealStatus;
  onChanged: (status: DealStatus) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  async function onSelect(next: DealStatus) {
    if (saving || next === status) {
      return;
    }
    setSaving(true);
    setMessage('');
    const result = await setDealStatus(dealId, next);
    setSaving(false);
    if (result.state === 'error') {
      setMessage(statusMessage(result.kind));
      return;
    }
    onChanged(result.status);
  }

  return (
    <View>
      <Text style={styles.label}>Set status</Text>
      <View style={styles.choices}>
        {choices.map((choice) => {
          const selected = choice === status;
          return (
            <Pressable
              accessibilityLabel={`Set deal status to ${dealStatusLabel(choice)}`}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: selected || saving }}
              disabled={selected || saving}
              key={choice}
              onPress={() => {
                void onSelect(choice);
              }}
              style={({ pressed }) => [
                styles.choice,
                selected && styles.selected,
                pressed && !selected && styles.pressed,
              ]}
            >
              <Text style={styles.choiceLabel}>{dealStatusLabel(choice)}</Text>
            </Pressable>
          );
        })}
      </View>
      {message !== '' ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: 8,
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  choice: {
    borderColor: '#666',
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 8,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  selected: {
    borderColor: '#111',
  },
  pressed: {
    opacity: 0.7,
  },
  choiceLabel: {
    fontSize: 16,
  },
  message: {
    fontSize: 15,
    marginTop: 8,
  },
});
