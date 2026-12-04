import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { noteAuthorView } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { addDealNote, loadDealNotes } from '../lib/load-deal-notes';
import type { DealNote } from '../lib/parse-deal-notes';

type NoteState =
  | { status: 'loading' }
  | { status: 'ready'; rows: DealNote[] }
  | { status: 'error'; message: string };

function noteMessage(kind: 'network' | 'unavailable', action: 'load' | 'add'): string {
  if (kind === 'network') {
    return action === 'load'
      ? 'Could not load notes. Check your connection and try again.'
      : 'Could not add the note. Check your connection and try again.';
  }
  return action === 'load' ? 'The notes could not be shown.' : 'The note could not be saved.';
}

export function DealNotes({ dealId }: { dealId: string }) {
  const session = useEmployeeSession();
  const view = noteAuthorView(session.roles);
  const [loaded, setLoaded] = useState<{ key: string; state: NoteState } | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState('');
  const loadKey = `${session.accountId ?? ''}:${dealId}:${view}`;
  const state: NoteState = loaded?.key === loadKey ? loaded.state : { status: 'loading' };

  useEffect(() => {
    if (!session.accountId) return;
    let cancelled = false;
    const key = `${session.accountId}:${dealId}:${view}`;
    void loadDealNotes(dealId, view).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        setLoaded({ key, state: { status: 'error', message: noteMessage(result.kind, 'load') } });
        return;
      }
      setLoaded({ key, state: { status: 'ready', rows: result.rows } });
    });
    return () => {
      cancelled = true;
    };
  }, [dealId, view, session.accountId]);

  async function onAdd() {
    const noteText = draft.trim();
    if (noteText.length === 0) {
      setFormMessage('Write a note before adding it.');
      return;
    }
    if (noteText.length > 2000) {
      setFormMessage('A note can be at most 2000 characters.');
      return;
    }
    setSaving(true);
    setFormMessage('');
    const result = await addDealNote(dealId, noteText, view);
    if (result.state === 'error') {
      setSaving(false);
      setFormMessage(noteMessage(result.kind, 'add'));
      return;
    }
    const refreshed = await loadDealNotes(dealId, view);
    setSaving(false);
    if (refreshed.state === 'error') {
      setFormMessage(noteMessage(refreshed.kind, 'load'));
      return;
    }
    setDraft('');
    setLoaded({ key: loadKey, state: { status: 'ready', rows: refreshed.rows } });
  }

  return (
    <View collapsable={false} style={styles.notes}>
      <Text style={styles.heading}>Notes</Text>
      <Text style={styles.note}>Notes are permanent. A correction is a new note.</Text>
      {state.status === 'loading' ? <ActivityIndicator /> : null}
      {state.status === 'error' ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
      ) : null}
      {state.status === 'ready' && state.rows.length === 0 ? (
        <Text style={styles.message}>No notes yet.</Text>
      ) : null}
      {state.status === 'ready'
        ? state.rows.map((note) => (
            <View key={note.noteId} style={styles.entry}>
              <Text style={styles.meta}>
                {note.authorName ?? note.authorEmployeeId} · {note.createdAt}
              </Text>
              <Text style={styles.body}>{note.noteText}</Text>
            </View>
          ))
        : null}
      <TextInput
        accessibilityLabel="Deal note"
        editable={!saving}
        multiline
        onChangeText={setDraft}
        placeholder="Write a note"
        scrollEnabled={false}
        style={styles.input}
        textAlignVertical="top"
        value={draft}
      />
      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={() => {
          void onAdd();
        }}
        style={({ pressed }) => [styles.button, pressed && styles.pressed, saving && styles.pressed]}
      >
        <Text style={styles.buttonLabel}>{saving ? 'Adding note…' : 'Add note'}</Text>
      </Pressable>
      {formMessage !== '' ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {formMessage}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notes: {
    marginTop: 12,
    minHeight: 180,
  },
  heading: {
    fontSize: 16,
    fontWeight: '600',
  },
  note: {
    fontSize: 14,
    marginTop: 4,
  },
  message: {
    fontSize: 15,
    marginTop: 8,
  },
  entry: {
    marginTop: 10,
  },
  meta: {
    fontSize: 14,
  },
  body: {
    fontSize: 16,
    marginTop: 2,
  },
  input: {
    borderColor: '#666',
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 16,
    height: 88,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  button: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pressed: {
    opacity: 0.7,
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
});
