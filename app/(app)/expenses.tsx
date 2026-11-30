import { ScrollView, StyleSheet, Text } from 'react-native';

import { RoleScreen } from '../../components/role-screen';
import {
  expenseAdminReviewPlaceholder,
  expenseFinalReviewPlaceholder,
  expenseStatusPlaceholder,
  expenseSubmissionPlaceholder,
} from '../../lib/access';
import { useEmployeeSession } from '../../lib/employee-session';

export default function ExpensesScreen() {
  return (
    <RoleScreen screen="expenses">
      <ExpensesHome />
    </RoleScreen>
  );
}

function ExpensesHome() {
  const session = useEmployeeSession();
  const roles = session.employee?.roles ?? [];
  const isAdmin = roles.includes('admin');
  const isFinalApprover = roles.includes('final_approver');

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading}>Your expenses</Text>
      <Text style={styles.message}>{expenseSubmissionPlaceholder}</Text>
      <Text style={styles.message}>{expenseStatusPlaceholder}</Text>
      {isAdmin ? (
        <>
          <Text style={styles.heading}>Expense review</Text>
          <Text style={styles.message}>{expenseAdminReviewPlaceholder}</Text>
        </>
      ) : null}
      {isFinalApprover ? <Text style={styles.message}>{expenseFinalReviewPlaceholder}</Text> : null}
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
