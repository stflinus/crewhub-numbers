import { Redirect } from 'expo-router';

/** Numbers no longer has its own sign-in. Bookmarks land on the shared Numbers home. */
export default function LoginScreen() {
  return <Redirect href="/numbers" />;
}
