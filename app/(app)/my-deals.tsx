import { GuardedUnavailable } from '../../components/unavailable-module';

export default function MyDealsScreen() {
  return <GuardedUnavailable screen="my-deals" />;
}
