import { GuardedUnavailable } from '../../components/unavailable-module';

export default function PayScreen() {
  return <GuardedUnavailable screen="pay" />;
}
