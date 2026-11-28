import { EmployeeDirectory } from '../../components/employee-directory';
import { RoleScreen } from '../../components/role-screen';

export default function EmployeesScreen() {
  return (
    <RoleScreen screen="employees">
      <EmployeeDirectory />
    </RoleScreen>
  );
}
