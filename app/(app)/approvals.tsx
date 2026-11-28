import { GuardedUnavailable } from '../../components/unavailable-module';

export default function ApprovalsScreen() {
  return <GuardedUnavailable screen="approvals" />;
}
