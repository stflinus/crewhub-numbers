import { ExpenseHome } from '../../components/expense-home';
import { RoleScreen } from '../../components/role-screen';

export default function ExpensesScreen() {
  return (
    <RoleScreen screen="expenses">
      <ExpenseHome />
    </RoleScreen>
  );
}
