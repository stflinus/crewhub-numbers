import { GuardedUnavailable } from '../../components/unavailable-module';

export default function ExpensesScreen() {
  return <GuardedUnavailable screen="expenses" />;
}
