import { UnavailableModule } from '../../components/unavailable-module';
import { RoleScreen } from '../../components/role-screen';
import { ShowReportPanel } from '../../components/show-report';
import { hasRole, screenMessages } from '../../lib/access';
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
  const roles = session.employee?.roles ?? [];
  if (!hasRole(roles, 'admin')) {
    return <UnavailableModule messages={screenMessages('reports', roles)} />;
  }
  return <ShowReportPanel />;
}
