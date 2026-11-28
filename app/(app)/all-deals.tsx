import { DealList } from '../../components/deal-list';
import { RoleScreen } from '../../components/role-screen';

export default function AllDealsScreen() {
  return (
    <RoleScreen screen="all-deals">
      <DealList source="all-deals" />
    </RoleScreen>
  );
}
