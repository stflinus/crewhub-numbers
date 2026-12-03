import { ProfitLossPanel } from '../../components/profit-loss-panel';
import { RoleScreen } from '../../components/role-screen';

export default function ProfitLossScreen() {
  return (
    <RoleScreen screen="profit-loss">
      <ProfitLossPanel />
    </RoleScreen>
  );
}
