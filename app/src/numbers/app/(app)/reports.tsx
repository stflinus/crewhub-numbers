import { RoleScreen } from '../../components/role-screen';
import { ShowReportPanel } from '../../components/show-report';
import { hasRole } from '../../lib/access';
import { useEmployeeSession } from '../../lib/employee-session';

export default function ReportsScreen() {
  return (
    <RoleScreen screen="reports">
      <ReportBody />
    </RoleScreen>
  );
}

function ReportBody() {
  const session = useEmployeeSession();
  return <ShowReportPanel canSync={hasRole(session.roles, 'admin')} />;
}
