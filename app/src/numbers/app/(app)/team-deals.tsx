import { DealList } from '../../components/deal-list';
import { RoleScreen } from '../../components/role-screen';

export default function TeamDealsScreen() {
  return (
    <RoleScreen screen="team-deals">
      <DealList source="team-deals" />
    </RoleScreen>
  );
}
