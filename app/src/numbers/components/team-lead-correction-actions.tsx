import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { correctionApprovalLabel } from '../lib/deal-corrections';
import {
  requestDealCorrectionChanges,
  teamLeadApproveDealCorrection,
} from '../lib/load-deal-corrections';
import type { DealRow } from '../lib/parse-deals';

function failureText(kind: 'network' | 'unavailable', message: string): string {
  return kind === 'network' ? 'Could not reach the server. Check your connection and try again.' : message;
}

/** Team-lead approve / request-changes controls for a first-approved office correction. */
export function TeamLeadCorrectionActions({
  deal,
  onChanged,
}: {
  deal: DealRow;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [errorText, setErrorText] = useState('');

  if (deal.correctionStatus !== 'first_approved') {
    return null;
  }

  async function approve() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setErrorText('');
    const result = await teamLeadApproveDealCorrection(deal.dealId);
    setBusy(false);
    if (result.state === 'error') {
      setErrorText(failureText(result.kind, result.message));
      return;
    }
    setMessage('Team lead approval saved. Waiting for Mike’s final approval.');
    onChanged();
  }

  async function requestChanges() {
    if (busy) return;
    if (note.trim() === '') {
      setErrorText('Enter what needs to change.');
      return;
    }
    setBusy(true);
    setMessage('');
    setErrorText('');
    const result = await requestDealCorrectionChanges(deal.dealId, note);
    setBusy(false);
    if (result.state === 'error') {
      setErrorText(failureText(result.kind, result.message));
      return;
    }
    setNote('');
    setMessage('Changes requested. Support or admin can edit and re-approve.');
    onChanged();
  }

  return (
    <View style={styles.box}>
      <Text style={styles.heading}>Team lead review</Text>
      <Text style={styles.detail}>{correctionApprovalLabel(deal.correctionStatus)}</Text>
      {deal.correctionChangeReason ? (
        <Text style={styles.detail}>Change reason: {deal.correctionChangeReason}</Text>
      ) : null}
      <Text style={styles.detail}>
        Approve this correction or request changes. Without a response, team lead approval is automatic after 24 hours. Mike’s final approval is still required.
      </Text>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void approve()} style={styles.button}>
        <Text>Approve as team lead</Text>
      </Pressable>
      <Text style={styles.label}>Request changes</Text>
      <TextInput
        accessibilityLabel="Request changes note"
        editable={!busy}
        maxLength={500}
        multiline
        onChangeText={setNote}
        placeholder="What needs to change?"
        style={styles.input}
        value={note}
      />
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void requestChanges()} style={styles.button}>
        <Text>Request changes</Text>
      </Pressable>
      {errorText !== '' ? (
        <Text accessibilityRole="alert" style={styles.detail}>
          {errorText}
        </Text>
      ) : null}
      {message !== '' ? <Text style={styles.detail}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    marginTop: 8,
    gap: 8,
  },
  heading: {
    fontWeight: '600',
  },
  detail: {
    color: '#444',
  },
  label: {
    marginTop: 4,
    fontWeight: '500',
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    padding: 8,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  button: {
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#888',
  },
});
