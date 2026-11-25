import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from './supabase';

// Show notifications even while the app is open.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

let currentToken: string | null = null;

const projectId = () =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

export type PushResult = 'on' | 'denied' | 'unsupported' | 'not_configured';

/**
 * Asks for permission (only if `ask` is true) and saves this phone's push token so the
 * server can send it notifications. Safe to call on every launch.
 */
export async function registerPush(personId: string, ask: boolean): Promise<PushResult> {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unsupported';
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'CrewHub',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return 'denied';
  const pid = projectId();
  if (!pid) return 'not_configured';
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: pid })).data;
    currentToken = token;
    // A token belongs to one phone; if someone else signed in on it before, move it to this person.
    await supabase.from('push_tokens').delete().eq('token', token);
    const { error } = await supabase.from('push_tokens')
      .insert({ person_id: personId, token, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
    if (error && !/duplicate/i.test(error.message)) throw new Error(error.message);
    return 'on';
  } catch (err) {
    console.warn('push registration failed', err);
    return 'unsupported'; // e.g. Expo Go on Android, which can't receive push
  }
}

export async function unregisterPush(): Promise<void> {
  if (!currentToken) return;
  await supabase.from('push_tokens').delete().eq('token', currentToken);
  currentToken = null;
}

export async function pushIsOn(personId: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') return false;
  const { count } = await supabase.from('push_tokens').select('id', { count: 'exact', head: true }).eq('person_id', personId);
  return (count ?? 0) > 0 && !!currentToken;
}
