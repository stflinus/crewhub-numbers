import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/tabs';
import type { ColorValue } from 'react-native';
import { C } from '../../components/theme';
import { canTravel, useAuth } from '../../lib/auth';
import { useData } from '../../lib/data';

export default function TabsLayout() {
  const { me } = useAuth();
  const { unread, openTickets } = useData();
  const icon = (name: React.ComponentProps<typeof Ionicons>['name']) =>
    ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} color={color as string} size={size} />;

  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: C.navy },
      headerTintColor: '#fff',
      headerTitleStyle: { fontWeight: '700' },
      tabBarActiveTintColor: C.accent,
      sceneStyle: { backgroundColor: C.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar', tabBarIcon: icon('calendar-outline') }} />
      <Tabs.Screen name="travel" options={{ title: 'Travel', tabBarIcon: icon('airplane-outline'), href: canTravel(me) ? undefined : null }} />
      <Tabs.Screen name="help-desk" options={{
        title: 'Help Desk', tabBarIcon: icon('chatbubbles-outline'),
        tabBarBadge: me?.role === 'admin' && openTickets > 0 ? openTickets : undefined,
      }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('menu-outline'), tabBarBadge: unread > 0 ? unread : undefined }} />
    </Tabs>
  );
}
