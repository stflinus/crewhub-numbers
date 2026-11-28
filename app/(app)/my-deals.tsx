import { DealList } from '../../components/deal-list';
import { RoleScreen } from '../../components/role-screen';

export default function MyDealsScreen() {
  return (
    <RoleScreen screen="my-deals">
      <DealList source="my-deals" />
    </RoleScreen>
  );
}
