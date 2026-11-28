import { GuardedUnavailable } from '../../components/unavailable-module';

export default function TeamsScreen() {
  return <GuardedUnavailable screen="teams" />;
}
