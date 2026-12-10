import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/tabs';
import type { ColorValue } from 'react-native';
import { C } from '../../components/theme';
import { canTravel, isAdmin, useAuth } from '../../lib/auth';
import { useData } from '../../lib/data';
import { useExpenseAccessOptional } from '../../lib/expense-access';

function HomeTabIcon({ color, size }: { color: ColorValue; size: number }) {
  return <Ionicons name="home-outline" color={String(color)} size={size} />;
}
function CalendarTabIcon({ color, size }: { color: ColorValue; size: number }) {
  return <Ionicons name="calendar-outline" color={String(color)} size={size} />;
}
function TravelTabIcon({ color, size }: { color: ColorValue; size: number }) {
  return <Ionicons name="airplane-outline" color={String(color)} size={size} />;
}
function HelpDeskTabIcon({ color, size }: { color: ColorValue; size: number }) {
  return <Ionicons name="chatbubbles-outline" color={String(color)} size={size} />;
}
function MoreTabIcon({ color, size }: { color: ColorValue; size: number }) {
  return <Ionicons name="menu-outline" color={String(color)} size={size} />;
}

export default function TabsLayout() {
  const { me } = useAuth();
  const { unread, openTickets } = useData();
  const locked = useExpenseAccessOptional()?.compliance?.locked === true;
  const hidden = locked ? null : undefined;

  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: C.card },
      headerTintColor: C.text,
      headerTitleStyle: { fontWeight: '700', color: C.text },
      headerShadowVisible: true,
      tabBarActiveTintColor: C.accent,
      tabBarInactiveTintColor: C.muted,
      tabBarStyle: { backgroundColor: C.card, borderTopColor: C.line },
      sceneStyle: { backgroundColor: C.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: HomeTabIcon, href: hidden }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar', tabBarIcon: CalendarTabIcon, href: hidden }} />
      <Tabs.Screen name="travel" options={{ title: 'Travel', tabBarIcon: TravelTabIcon, href: locked || !canTravel(me) ? null : undefined }} />
      <Tabs.Screen name="help-desk" options={{
        title: 'Help Desk', tabBarIcon: HelpDeskTabIcon, href: hidden,
        tabBarBadge: isAdmin(me) && openTickets > 0 ? openTickets : undefined,
      }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: MoreTabIcon, tabBarBadge: unread > 0 ? unread : undefined }} />
    </Tabs>
  );
}
