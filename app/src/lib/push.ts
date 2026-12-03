import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { deviceLabel, toast } from './errors';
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
 * Creates the Android channel this SDK can accept in Expo Go.
 *
 * A vibration pattern is a JavaScript number array. Expo Go's channel module turns that
 * array into a Java NullPointerException (`Object.getClass()` on a null entry) inside
 * `setNotificationChannelAsync`. The string "default" is also the wrong sound option: the
 * native module treats it as a custom sound file name. Omitting both leaves the system
 * sound, and high importance keeps the system vibration. A remaining failure is recorded
 * and does not stop the rest of the app.
 */
async function ensureAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'CrewHub',
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
      showBadge: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('notification channel setup failed', err);
    toast('Notification setup failed on this phone. The rest of the app is still available.', 'error');
    try {
      await supabase.rpc('log_error', {
        p_area: 'app/notifications/channel',
        p_message: message,
        p_details: err instanceof Error && err.stack ? { stack: err.stack.slice(0, 2000) } : null,
        p_user_agent: deviceLabel(),
        p_url: '/notifications',
      });
    } catch {
      /* logging must not throw */
    }
  }
}

/**
 * Asks for permission (only if `ask` is true) and saves this phone's push token so the
 * server can send it notifications. Safe to call on every launch.
 */
export async function registerPush(personId: string, ask: boolean): Promise<PushResult> {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unsupported';
  await ensureAndroidNotificationChannel();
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
