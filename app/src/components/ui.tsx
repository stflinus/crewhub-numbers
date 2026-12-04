import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import { ComponentProps, ReactNode, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { d, iso } from '../lib/dates';
import { onToast } from '../lib/errors';
import { C, Tone, TONE } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** Scrollable page with pull-to-refresh. */
export function Screen({ children, onRefresh, padded = true }: { children: ReactNode; onRefresh?: () => Promise<unknown>; padded?: boolean }) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  }, [onRefresh]);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={padded ? s.screen : undefined}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} /> : undefined}>
      {children}
    </ScrollView>
  );
}

export function Card({ title, sub, right, children, style }: { title?: string; sub?: string; right?: ReactNode; children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[s.card, style]}>
      {(title || right) && (
        <View style={s.cardHead}>
          <View style={{ flex: 1 }}>
            {title && <Text style={s.cardTitle}>{title}</Text>}
            {sub && <Text style={s.small}>{sub}</Text>}
          </View>
          {right}
        </View>
      )}
      <View style={s.cardBody}>{children}</View>
    </View>
  );
}

export function Badge({ tone = 'grey', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <View style={[s.badge, { backgroundColor: TONE[tone].bg }]}>
      <Text style={[s.badgeText, { color: TONE[tone].fg }]}>{children}</Text>
    </View>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <Text style={s.empty}>{children}</Text>;
}

export function Loading() {
  return <View style={s.center}><ActivityIndicator size="large" color={C.accent} /></View>;
}

export function Muted({ children, style }: { children: ReactNode; style?: object }) {
  return <Text style={[s.small, style]}>{children}</Text>;
}

export function Button({ title, onPress, kind = 'primary', disabled, busy, icon, small }: {
  title: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger' | 'success'; disabled?: boolean; busy?: boolean; icon?: IconName; small?: boolean;
}) {
  const bg = { primary: C.accent, ghost: '#fff', danger: C.red, success: C.green }[kind];
  const fg = kind === 'ghost' ? C.text : '#fff';
  return (
    <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: bg, borderColor: kind === 'ghost' ? C.line : bg, opacity: disabled || busy ? 0.5 : pressed ? 0.8 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} size="small" /> : icon ? <Ionicons name={icon} size={small ? 15 : 18} color={fg} /> : null}
      <Text style={[s.btnText, small && { fontSize: 14 }, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

/** A tappable list row. */
export function Row({ title, sub, right, onPress, icon, last, bold }: {
  title: ReactNode; sub?: ReactNode; right?: ReactNode; onPress?: () => void; icon?: IconName; last?: boolean; bold?: boolean;
}) {
  const body = (
    <View style={[s.row, !last && s.rowLine]}>
      {icon && <Ionicons name={icon} size={20} color={C.accent} style={{ marginRight: 12 }} />}
      <View style={{ flex: 1 }}>
        {typeof title === 'string' ? <Text style={[s.rowTitle, bold && { fontWeight: '700' }]}>{title}</Text> : title}
        {sub ? (typeof sub === 'string' ? <Text style={s.small}>{sub}</Text> : sub) : null}
      </View>
      {right}
      {onPress && <Ionicons name="chevron-forward" size={18} color="#98a2b3" style={{ marginLeft: 6 }} />}
    </View>
  );
  return onPress ? <Pressable onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>{body}</Pressable> : body;
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor="#98a2b3" {...props}
        style={[s.input, props.multiline && { minHeight: 110, textAlignVertical: 'top' }, props.style]} />
      {hint && <Text style={[s.small, { marginTop: 4 }]}>{hint}</Text>}
    </View>
  );
}

/** Row of choices (a phone-friendly dropdown). */
export function Choice<T extends string>({ label, value, onChange, options }: {
  label?: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[];
}) {
  return (
    <View style={{ marginBottom: 12 }}>
      {label && <Text style={s.label}>{label}</Text>}
      <View style={s.chips}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityState={{ selected: on }}
              style={[s.chip, on && { backgroundColor: C.accent, borderColor: C.accent }]}>
              <Text style={[s.chipText, on && { color: '#fff' }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Date picker for "yyyy-MM-dd" values. */
export function DateField({ label, value, onChange, minimum, maximum, disabled }: {
  label: string; value: string; onChange: (v: string) => void; minimum?: string; maximum?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = value ? d(value) : new Date();
  const show = () => {
    if (disabled) return;
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: current, mode: 'date',
        minimumDate: minimum ? d(minimum) : undefined,
        maximumDate: maximum ? d(maximum) : undefined,
        onChange: (e, date) => { if (e.type === 'set' && date) onChange(iso(date)); },
      });
    } else setOpen((o) => !o);
  };
  if (Platform.OS === 'web') {
    return <Field label={label} value={value} onChangeText={onChange} placeholder="YYYY-MM-DD" editable={!disabled} />;
  }
  return (
    <View style={{ marginBottom: 12, opacity: disabled ? 0.7 : 1 }}>
      <Text style={s.label}>{label}</Text>
      <Pressable onPress={show} disabled={disabled} style={[s.input, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
        <Text style={{ fontSize: 16, color: value ? C.text : '#98a2b3' }}>{value ? format(current, 'EEE, MMM d, yyyy') : 'Choose a date'}</Text>
        <Ionicons name="calendar-outline" size={18} color={C.muted} />
      </Pressable>
      {open && Platform.OS === 'ios' && !disabled && (
        <DateTimePicker value={current} mode="date" display="inline"
          minimumDate={minimum ? d(minimum) : undefined}
          maximumDate={maximum ? d(maximum) : undefined}
          onChange={(_e, date) => { if (date) onChange(iso(date)); }} />
      )}
    </View>
  );
}

export function Toasts() {
  const [items, setItems] = useState<{ id: number; text: string; kind: 'error' | 'ok' }[]>([]);
  useEffect(() => onToast(({ text, kind }) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'error' ? 6000 : 2500);
  }), []);
  if (!items.length) return null;
  return (
    <SafeAreaView edges={['bottom']} style={s.toasts} pointerEvents="box-none">
      {items.map((i) => (
        <Pressable key={i.id} onPress={() => setItems((x) => x.filter((y) => y.id !== i.id))}
          style={[s.toast, { backgroundColor: i.kind === 'error' ? C.red : C.navy }]}>
          <Text style={{ color: '#fff', fontSize: 15 }}>{i.text}</Text>
        </Pressable>
      ))}
    </SafeAreaView>
  );
}

export const TeamDot = ({ color }: { color: string }) => <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color, marginRight: 6 }} />;

export const s = StyleSheet.create({
  screen: { padding: 16, gap: 14, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, backgroundColor: C.bg },
  card: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: C.text },
  cardBody: { paddingHorizontal: 16, paddingVertical: 10 },
  small: { fontSize: 13, color: C.muted, lineHeight: 18 },
  body: { fontSize: 15, color: C.text, lineHeight: 21 },
  h1: { fontSize: 24, fontWeight: '800', color: C.text },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  badgeText: { fontSize: 12, fontWeight: '700' },
  empty: { color: C.muted, fontSize: 15, paddingVertical: 10 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1 },
  btnSmall: { paddingVertical: 8, paddingHorizontal: 12 },
  btnText: { fontSize: 16, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#d0d5dd' },
  rowTitle: { fontSize: 16, color: C.text, fontWeight: '600' },
  label: { fontSize: 14, fontWeight: '600', color: '#344054', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#cfd6df', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16, backgroundColor: '#fff', color: C.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { fontSize: 14, fontWeight: '600', color: C.text },
  toasts: { position: 'absolute', left: 16, right: 16, bottom: 70, gap: 8 },
  toast: { padding: 14, borderRadius: 12, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, elevation: 4 },
});
