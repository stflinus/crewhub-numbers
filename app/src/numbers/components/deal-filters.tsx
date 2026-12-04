import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  clearedDealFilters,
  dealFilterChoices,
  filtersAreClear,
  type DealFilterChoice,
  type DealFilters,
} from '../lib/filter-deals';
import type { DealRow } from '../lib/parse-deals';

type Choice = {
  choice: DealFilterChoice;
  label: string;
};

function choiceLabel(choice: DealFilterChoice, choices: readonly Choice[]): string {
  const match = choices.find(
    (item) =>
      item.choice.kind === choice.kind &&
      (item.choice.kind !== 'value' || choice.kind !== 'value' || item.choice.value === choice.value),
  );
  return match?.label ?? 'All';
}

function FilterControl({
  label,
  choice,
  choices,
  onChange,
}: {
  label: string;
  choice: DealFilterChoice;
  choices: readonly Choice[];
  onChange: (choice: DealFilterChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = choiceLabel(choice, choices);
  return (
    <View style={styles.control}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityLabel={`${label} filter, ${current}`}
        accessibilityRole="button"
        onPress={() => setOpen((value) => !value)}
        style={styles.summary}
      >
        <Text style={styles.summaryLabel}>{current}</Text>
      </Pressable>
      {open
        ? choices.map((item) => {
            const selected =
              item.choice.kind === choice.kind &&
              (item.choice.kind !== 'value' ||
                choice.kind !== 'value' ||
                item.choice.value === choice.value);
            return (
              <Pressable
                accessibilityLabel={`${label} ${item.label}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                key={`${item.choice.kind}:${item.choice.kind === 'value' ? item.choice.value : item.choice.kind}`}
                onPress={() => {
                  onChange(item.choice);
                  setOpen(false);
                }}
                style={[styles.choice, selected && styles.selected]}
              >
                <Text style={styles.choiceLabel}>{item.label}</Text>
              </Pressable>
            );
          })
        : null}
    </View>
  );
}

export function DealFiltersBar({
  rows,
  filters,
  onChange,
}: {
  rows: readonly DealRow[];
  filters: DealFilters;
  onChange: (filters: DealFilters) => void;
}) {
  const available = dealFilterChoices(rows);
  const showChoices: Choice[] = [
    { choice: { kind: 'all' }, label: 'All' },
    ...available.shows.map((show) => ({
      choice: { kind: 'value' as const, value: show },
      label: show,
    })),
  ];
  const roadChoices: Choice[] = [
    { choice: { kind: 'all' }, label: 'All' },
    ...(available.blankRoadTeam ? [{ choice: { kind: 'blank' as const }, label: 'No road team' }] : []),
    ...available.roadTeams.map((team) => ({
      choice: { kind: 'value' as const, value: team.teamId },
      label: team.teamName,
    })),
  ];
  const repChoices: Choice[] = [
    { choice: { kind: 'all' }, label: 'All' },
    ...available.reps.map((rep) => ({
      choice: { kind: 'value' as const, value: rep.value },
      label: rep.label,
    })),
  ];
  return (
    <View>
      <FilterControl
        choice={filters.show}
        choices={showChoices}
        label="Show"
        onChange={(show) => onChange({ ...filters, show })}
      />
      <FilterControl
        choice={filters.roadTeamId}
        choices={roadChoices}
        label="Road team"
        onChange={(roadTeamId) => onChange({ ...filters, roadTeamId })}
      />
      <FilterControl
        choice={filters.rep}
        choices={repChoices}
        label="Rep"
        onChange={(rep) => onChange({ ...filters, rep })}
      />
      <Text style={styles.hint}>Capitalization variants are one rep. Notes stay out of this list.</Text>
      {filtersAreClear(filters) ? null : (
        <Pressable
          accessibilityLabel="Clear filters"
          accessibilityRole="button"
          onPress={() => onChange(clearedDealFilters)}
          style={styles.clear}
        >
          <Text style={styles.choiceLabel}>Clear filters</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  control: {
    marginBottom: 8,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
  },
  summary: {
    alignSelf: 'flex-start',
    borderColor: '#666',
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  summaryLabel: {
    fontSize: 16,
  },
  choice: {
    alignSelf: 'flex-start',
    borderColor: '#666',
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  selected: {
    borderColor: '#111',
  },
  choiceLabel: {
    fontSize: 16,
  },
  hint: {
    fontSize: 14,
    marginBottom: 8,
  },
  clear: {
    alignSelf: 'flex-start',
    borderColor: '#666',
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
