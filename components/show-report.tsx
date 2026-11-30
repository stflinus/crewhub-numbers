import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { loadConfirmedRoadTeams } from '../lib/load-report-teams';
import { loadManifestPreview } from '../lib/load-manifest-preview';
import {
  averageWrittenSale,
  buildCallCenterReport,
  buildShowReport,
  callCenterShare,
  callCenterShowRate,
  type CallCenterMetrics as CallCenterMetricCounts,
  formatCents,
  formatPercent,
  formatRational,
  formatRationalCents,
  reportAsOf,
  selectionTitle,
  unavailableReportMetrics,
  type ConfirmedRoadTeam,
  type MetricGroup,
  type ShowSelection,
  type ShowTaggedRecord,
} from '../lib/show-report';
import type { ManifestPreviewPayload } from '../supabase/functions/_shared/interpret-manifest-preview';

type ReportState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; preview: ManifestPreviewPayload; teams: ConfirmedRoadTeam[]; teamsUnavailable: boolean };

export function ShowReportPanel() {
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [mode, setMode] = useState<'road' | 'call-center'>('road');
  const [rep, setRep] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [callTeam, setCallTeam] = useState<string | null>(null);
  const [showSelection, setShowSelection] = useState<ShowSelection>('ytd');
  const [detailsOpen, setDetailsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadManifestPreview(), loadConfirmedRoadTeams()]).then(([preview, teams]) => {
      if (cancelled) {
        return;
      }
      if (preview.state === 'error') {
        const message =
          preview.kind === 'network'
            ? 'Could not load the show report. Check your connection and try again.'
            : preview.kind === 'not-configured'
              ? 'The Google manifest credential is not configured on the server yet.'
              : 'The show report could not be shown.';
        setState({ status: 'error', message });
        return;
      }
      setState({
        status: 'ready',
        preview: preview.preview,
        teams: teams.state === 'ready' ? teams.teams : [],
        teamsUnavailable: teams.state === 'unavailable',
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading the show report…</Text>
      </ScrollView>
    );
  }
  if (state.status === 'error') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
      </ScrollView>
    );
  }

  const records: ShowTaggedRecord[] = state.preview.shows.flatMap((show) =>
    show.entries
      .filter((entry) => entry.kind === 'record')
      .map((record) => ({
        ...record,
        spreadsheetId: show.spreadsheetId,
        sheetId: show.sheetId,
        showName: show.tab,
        showStart: show.showStart,
        showEnd: show.showEnd,
      })),
  );
  const teamLeads = Object.fromEntries(state.preview.shows.map((show) => [show.sheetId, show.teamLeadCell]));
  const report = buildShowReport({
    records,
    mappings: state.teams,
    rep,
    teamId,
    teamLeads,
    showSelection,
    asOf: reportAsOf(new Date()),
    missingShows: state.preview.missingShows,
    outsideColumnRows: state.preview.shows.flatMap((show) => show.outsideColumnRows),
    coverage: null,
    coverages: state.preview.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
  });
  const asOf = reportAsOf(new Date());
  const callCenter = buildCallCenterReport({
    records,
    showSelection,
    asOf,
    team: callTeam,
  });
  const selectedShow = state.preview.shows.find((show) => show.sheetId === showSelection);
  const showLabel = showSelection === 'ytd' ? 'YTD — loaded shows' : (selectedShow?.tab ?? 'YTD — loaded shows');
  const teamName = report.teams.find((team) => team.teamId === teamId)?.teamName ?? null;
  const title =
    mode === 'road' ? selectionTitle(showLabel, rep, teamName) : selectionTitle(showLabel, callTeam, null);
  const includedShows = mode === 'road' ? report.includedShows : callCenter.includedShows;
  return (
    <ScrollView contentContainerStyle={styles.list}>
      <ChoiceRow
        label="Report"
        value={mode}
        choices={[
          { id: 'road', label: 'Road reps' },
          { id: 'call-center', label: 'Call-center teams' },
        ]}
        onChange={(next) => setMode(next === 'call-center' ? 'call-center' : 'road')}
      />
      <ChoiceRow
        label="Show"
        value={String(showSelection)}
        choices={[
          { id: 'ytd', label: 'YTD — loaded shows' },
          ...state.preview.shows.map((show) => ({ id: String(show.sheetId), label: show.tab })),
        ]}
        onChange={(next) => {
          if (next === 'ytd') {
            setShowSelection('ytd');
            return;
          }
          const sheetId = Number(next);
          setShowSelection(state.preview.shows.some((show) => show.sheetId === sheetId) ? sheetId : 'ytd');
        }}
      />
      {mode === 'road' ? (
        <>
          <ChoiceRow
            label="Road team"
            value={teamId ?? 'all'}
            choices={[
              { id: 'all', label: 'All road teams' },
              ...report.teams.map((team) => ({ id: team.teamId, label: team.teamName })),
            ]}
            onChange={(next) => setTeamId(next === 'all' ? null : next)}
          />
          <ChoiceRow
            label="Rep"
            value={rep ?? 'all'}
            choices={[{ id: 'all', label: 'All reps' }, ...report.repNames.map((name) => ({ id: name, label: name }))]}
            onChange={(next) => setRep(next === 'all' ? null : next)}
          />
          {state.teamsUnavailable ? (
            <Text style={styles.note}>Road teams are unavailable.</Text>
          ) : report.teams.length === 0 ? (
            <Text style={styles.note}>No confirmed road teams.</Text>
          ) : null}
        </>
      ) : (
        <ChoiceRow
          label="Call-center team"
          value={callTeam ?? 'all'}
          choices={[
            { id: 'all', label: 'All call-center teams' },
            ...callCenter.teamNames.map((name) => ({ id: name, label: name })),
          ]}
          onChange={(next) => setCallTeam(next === 'all' ? null : next)}
        />
      )}
      <Text style={styles.note}>Demo: written deals counted as paid.</Text>
      <Text style={styles.heading}>{title}</Text>
      {showSelection === 'ytd' ? (
        <Text style={styles.note}>
          Includes {includedShows.length === 0 ? 'no loaded shows' : includedShows.join(', ')}. The full year is not
          loaded.
        </Text>
      ) : null}
      {mode === 'road' ? (
        <GroupMetrics group={report.selected} />
      ) : (
        <CallCenterMetrics metrics={callCenter.selected} />
      )}
      {mode === 'road' ? (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: detailsOpen }}
        onPress={() => setDetailsOpen((open) => !open)}
        style={styles.detailsButton}
      >
        <Text style={styles.heading}>Details</Text>
      </Pressable>
      ) : null}
      {mode === 'road' && detailsOpen ? (
        <View>
          <Text style={styles.subheading}>Full show</Text>
          <Metric label="Attended tours" value={String(report.reconciliation.tours)} />
          <Metric label="YES tours" value={String(report.reconciliation.yesTours)} />
          <Metric label="POP tours" value={String(report.reconciliation.popTours)} />
          <Metric label="NQ tours" value={String(report.reconciliation.nqTours)} />
          <Metric label="Written deals" value={String(report.reconciliation.deals)} />
          <Metric label="Written sales" value={formatCents(report.reconciliation.salesCents)} />
          <Metric label="Allocated sales" value={formatCents(report.reconciliation.allocatedSalesCents)} />
          <Metric label="Unallocated sales" value={formatCents(report.reconciliation.unallocatedSalesCents)} />
          <Text style={styles.note}>
            Read {state.preview.range}.{' '}
            {state.preview.coverage?.complete
              ? `This covers all ${state.preview.coverage.gridRows} rows and ${state.preview.coverage.gridColumns} columns.`
              : 'Full-tab coverage is not confirmed.'}
          </Text>
          <Text style={styles.note}>
            Close percentage = paid deal credit ÷ tour credit for that category. POP and NQ percentages use attended
            tour credit. Average written sale = written sales ÷ written deal credit.
          </Text>
          <Text style={styles.subheading}>Data exceptions</Text>
          {report.exceptions.length === 0 ? (
            <Text style={styles.line}>No data exceptions.</Text>
          ) : (
            report.exceptions.map((exception) => (
              <Text key={`${exception.sourceRow}-${exception.reason}`} style={styles.line}>
                {exception.sourceRow > 0 ? `Row ${exception.sourceRow}` : 'Read'}
                {exception.bookingId !== '' ? `, booking ${exception.bookingId}` : ''}: {exception.reason}
                {exception.salesCents > 0 ? ` ${formatCents(exception.salesCents)} remains in the show total.` : ''}
              </Text>
            ))
          )}
          <Text style={styles.subheading}>Unavailable</Text>
          {unavailableReportMetrics.map((metric) => (
            <Text key={metric.name} style={styles.line}>
              {metric.name}: Unavailable. Needs {metric.needs}
            </Text>
          ))}
        </View>
      ) : mode === 'call-center' && state.preview.shows.some((show) => show.coverage === null || !show.coverage.complete) ? (
        <Text style={styles.note}>Full-tab coverage is not confirmed.</Text>
      ) : null}
    </ScrollView>
  );
}

function CallCenterMetrics({ metrics }: { metrics: CallCenterMetricCounts }) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? 'Unavailable. No shown tours.';
  return (
    <View>
      <Metric label="Confirmed appointments" value={String(metrics.confirmed)} />
      <Metric label="Shown tours" value={String(metrics.shown)} />
      <Metric label="Show rate" value={rate ?? 'Unavailable. No confirmed appointments.'} />
      <Metric label="YES tours" value={String(metrics.yes)} />
      <Metric label="POP tours" value={String(metrics.pop)} />
      <Metric label="NQ tours" value={String(metrics.nq)} />
      <Metric label="YES %" value={share(metrics.yes)} />
      <Metric label="POP %" value={share(metrics.pop)} />
      <Metric label="NQ %" value={share(metrics.nq)} />
      <Metric label="Purchase %" value={share(metrics.purchases)} />
    </View>
  );
}

function ratioLabel(part: MetricGroup['tours'], whole: MetricGroup['tours'], empty: string): string {
  if (whole.n === 0) {
    return empty;
  }
  return formatPercent(part, whole);
}

function GroupMetrics({ group }: { group: MetricGroup }) {
  const average = averageWrittenSale(group);
  return (
    <View>
      <Metric label="Tours" value={formatRational(group.tours)} />
      <Metric label="YES tours" value={formatRational(group.yesTours)} />
      <Metric label="POP tours" value={formatRational(group.popTours)} />
      <Metric label="NQ tours" value={formatRational(group.nqTours)} />
      <Metric label="Written deals" value={formatRational(group.deals)} />
      <Metric label="Written sales" value={formatRationalCents(group.sales)} />
      <Metric
        label="Close percentage, all attended"
        value={ratioLabel(group.deals, group.tours, 'Unavailable. No attended tours.')}
      />
      <Metric
        label="Close percentage, YES"
        value={ratioLabel(group.yesDeals, group.yesTours, 'Unavailable. No YES tours.')}
      />
      <Metric
        label="Close percentage, POP"
        value={ratioLabel(group.popDeals, group.popTours, 'Unavailable. No POP tours.')}
      />
      <Metric
        label="Close percentage, NQ"
        value={ratioLabel(group.nqDeals, group.nqTours, 'Unavailable. No NQ tours.')}
      />
      <Metric
        label="POP percentage"
        value={ratioLabel(group.popTours, group.tours, 'Unavailable. No attended tours.')}
      />
      <Metric
        label="NQ percentage"
        value={ratioLabel(group.nqTours, group.tours, 'Unavailable. No attended tours.')}
      />
      <Metric
        label="Average written sale"
        value={average === null ? 'Unavailable. No written deals.' : formatRationalCents(average)}
      />
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Text style={styles.line}>
      {label}: {value}
    </Text>
  );
}

function ChoiceRow({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: readonly { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <View style={styles.choices}>
      <Text style={styles.choiceLabel}>{label}</Text>
      {choices.map((choice) => {
        const selected = choice.id === value;
        return (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(choice.id)}
            style={selected ? styles.choiceSelected : styles.choice}
          >
            <Text style={styles.choiceText}>{choice.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  list: {
    padding: 24,
  },
  heading: {
    fontSize: 20,
    fontWeight: '600',
    marginTop: 16,
  },
  subheading: {
    fontSize: 17,
    fontWeight: '600',
    marginTop: 12,
  },
  note: {
    fontSize: 14,
    marginTop: 6,
  },
  line: {
    fontSize: 16,
    marginTop: 4,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: 8,
  },
  choiceLabel: {
    fontSize: 16,
    fontWeight: '600',
    marginRight: 8,
  },
  choice: {
    borderColor: '#666',
    borderWidth: 1,
    borderRadius: 6,
    marginRight: 8,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  choiceSelected: {
    borderColor: '#163',
    borderWidth: 1,
    borderRadius: 6,
    marginRight: 8,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#e7f3ec',
  },
  choiceText: {
    fontSize: 15,
  },
  detailsButton: {
    alignSelf: 'flex-start',
  },
});
