import { ScrollView, StyleSheet, Text } from 'react-native';

import { CommissionReviewList } from '../../components/commission-review';
import { RoleScreen } from '../../components/role-screen';
import {
  allowsFirstApproval,
  approvedPayPlaceholder,
  firstApprovalIsProvisional,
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
  const roles = session.roles;
  const isAdmin = roles.includes('admin');
  const isFinalApprover = roles.includes('final_approver');
  const firstApproval = allowsFirstApproval(roles);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading}>Approved statement</Text>
      <Text style={styles.message}>Approved pay appears after admin approval and then final approval.</Text>
      <Text style={styles.message}>{approvedPayPlaceholder}</Text>
      {firstApproval ? (
        <>
          <Text style={styles.heading}>First approval</Text>
          <Text style={styles.message}>{payFirstApprovalPlaceholder}</Text>
          {firstApprovalIsProvisional(roles) ? (
            <Text style={styles.message}>
              This first-approval access is provisional. It can be removed without changing administrator access.
            </Text>
          ) : null}
        </>
      ) : null}
      {isAdmin ? (
        <>
          <Text style={styles.heading}>Commission preparation</Text>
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
