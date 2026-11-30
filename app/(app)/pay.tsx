import { ScrollView, StyleSheet, Text } from 'react-native';

import { CommissionReviewList } from '../../components/commission-review';
import { RoleScreen } from '../../components/role-screen';
import {
  approvedPayPlaceholder,
  payFinalApprovalPlaceholder,
  payFirstApprovalPlaceholder,
} from '../../lib/access';
import { useEmployeeSession } from '../../lib/employee-session';

export default function PayScreen() {
  return (
    <RoleScreen screen="pay">
      <PayHome />
    </RoleScreen>
  );
}

function PayHome() {
  const session = useEmployeeSession();
  const roles = session.employee?.roles ?? [];
  const isAdmin = roles.includes('admin');
  const isFinalApprover = roles.includes('final_approver');

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading}>Approved statement</Text>
      <Text style={styles.message}>Approved pay appears after admin approval and then final approval.</Text>
      <Text style={styles.message}>{approvedPayPlaceholder}</Text>
      {isAdmin ? (
        <>
          <Text style={styles.heading}>Commission preparation</Text>
          <Text style={styles.message}>{payFirstApprovalPlaceholder}</Text>
          <CommissionReviewList />
        </>
      ) : null}
      {isFinalApprover ? <Text style={styles.message}>{payFinalApprovalPlaceholder}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 24,
  },
  heading: {
    fontSize: 20,
    fontWeight: '600',
    marginTop: 8,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
  },
});
