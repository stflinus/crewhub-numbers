import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';
import { Text, View } from 'react-native';
import { Badge, Button, Card, Muted, Row, s, Screen } from '../../components/ui';
import { isAdmin, isTravel, useAuth } from '../../lib/auth';
import { WEB_URL } from '../../lib/config';
import { useExpenseAccessOptional } from '../../lib/expense-access';
import { useData } from '../../lib/data';
import { formatRoles } from '../../lib/types';

export default function More() {
  const { me, signOut } = useAuth();
  const { unread, teamOf, timeOff } = useData();
  const locked = useExpenseAccessOptional()?.compliance?.locked === true;
  if (!me) return null;
  const pending = isAdmin(me) ? timeOff.filter((t) => t.status === 'pending').length : 0;
  const web = (path: string) => void WebBrowser.openBrowserAsync(`${WEB_URL}${path}`);

  return (
    <Screen>
      <Card>
        <Text style={[s.rowTitle, { fontSize: 18 }]}>{me.full_name}</Text>
        <Muted>{formatRoles(me)}{me.team_id ? ` · ${teamOf(me.team_id)?.name ?? ''}` : ''}</Muted>
      </Card>
      <Card>
        {!locked && <Row icon="stats-chart-outline" title="Numbers" sub="Sales, show reports, and commissions" onPress={() => router.push('/numbers')} />}
        <Row icon="document-text-outline" title="Expenses" sub="Weekly reimbursement" onPress={() => router.push('/numbers/expenses')} />
        {!locked && isAdmin(me) && <Row icon="pie-chart-outline" title="P&L" sub="Show profit and loss" onPress={() => router.push('/numbers/profit-loss')} />}
        {!locked && <Row icon="notifications-outline" title="Notifications" onPress={() => router.push('/notifications')}
          right={unread > 0 ? <Badge tone="red">{unread}</Badge> : undefined} />}
        {!locked && <Row icon="cash-outline" title="Pay" sub="Paystubs and Deals Paid sheets" onPress={() => router.push('/pay')} />}
        {!locked && <Row icon="umbrella-outline" title="Time Off" sub="Request time off and see your requests" onPress={() => router.push('/time-off')}
          right={pending > 0 ? <Badge tone="amber">{pending} to review</Badge> : undefined} />}
        {!locked && isAdmin(me) && <Row icon="people-outline" title="People" sub="Roles, teams, and accounts" onPress={() => router.push('/people')} />}
        {!locked && isAdmin(me) && <Row icon="git-network-outline" title="Teams" sub="Members and temporary assignments" onPress={() => router.push('/teams')} />}
        {!locked && isAdmin(me) && <Row icon="list-outline" title="Activity" sub="Who did what" onPress={() => router.push('/activity')} />}
        {!locked && isAdmin(me) && <Row icon="bug-outline" title="Errors" sub="Problems people ran into" onPress={() => router.push('/errors')} />}
        <Row icon="person-circle-outline" title="Account" sub="Password and notification settings" onPress={() => router.push('/account')} last />
      </Card>
      {!locked && (isAdmin(me) || isTravel(me)) && !!WEB_URL && (
        <Card title="On the website" sub="These are easier on a computer, so they open the CrewHub website">
          {isAdmin(me) && <Row icon="cloud-upload-outline" title="Upload paystubs" onPress={() => web('/pay')} />}
          {isAdmin(me) && <Row icon="folder-outline" title="Projects" onPress={() => web('/projects')} />}
          <Row icon="airplane-outline" title="Add or edit trips" onPress={() => web('/travel')} last />
        </Card>
      )}
      <Button title="Sign out" kind="ghost" icon="log-out-outline" onPress={() => void signOut()} />
      <View style={{ alignItems: 'center' }}>
        <Muted>Version {Constants.expoConfig?.version ?? ''}</Muted>
      </View>
    </Screen>
  );
}
