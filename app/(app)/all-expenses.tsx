import { GuardedUnavailable } from '../../components/unavailable-module';

export default function AllExpensesScreen() {
  return <GuardedUnavailable screen="all-expenses" />;
}
