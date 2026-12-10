import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  chicagoTodayIso,
  clampDateRangeToRelease,
  clearedDateRange,
  dateRangeIsActive,
  dateRangeLabel,
  normalizeDateRange,
  ytdDateRange,
  type DateRangeFilter,
} from '../lib/date-range';

export function DateRangeFilterControls({
  value,
  onChange,
  releaseThrough = null,
}: {
  value: DateRangeFilter;
  onChange: (next: DateRangeFilter) => void;
  releaseThrough?: string | null;
}) {
  const today = chicagoTodayIso();
  const maxEnd = releaseThrough && releaseThrough < today ? releaseThrough : today;
  const active = dateRangeIsActive(value);

  function emit(next: DateRangeFilter) {
    onChange(clampDateRangeToRelease(normalizeDateRange(next), releaseThrough));
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>From</Text>
      <TextInput
        accessibilityLabel="Start date"
        style={styles.input}
        value={value.start ?? ''}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(start) => emit({ ...value, start: start.trim() || null })}
      />
      <Text style={styles.label}>To</Text>
      <TextInput
        accessibilityLabel="End date"
        style={styles.input}
        value={value.end ?? ''}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(end) => emit({ ...value, end: end.trim() || null })}
      />
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={() => emit(clampDateRangeToRelease(ytdDateRange(maxEnd), releaseThrough))}
          style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
        >
          <Text style={styles.chipText}>YTD</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!active}
          onPress={() => emit(clearedDateRange())}
          style={({ pressed }) => [styles.chip, !active && styles.chipDisabled, pressed && styles.pressed]}
        >
          <Text style={styles.chipText}>Reset</Text>
        </Pressable>
      </View>
      {active ? <Text style={styles.hint}>{dateRangeLabel(value)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 6,
    marginBottom: 12,
  },
  label: {
    color: '#555',
    fontSize: 13,
  },
  input: {
    borderColor: '#999',
    borderWidth: 1,
    fontSize: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  chip: {
    borderColor: '#111',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  chipText: {
    fontSize: 14,
  },
  pressed: {
    opacity: 0.7,
  },
  hint: {
    color: '#555',
    fontSize: 13,
  },
});
