/** A profile response is current only when its request was not cancelled and logout has not moved the token. */
export function isCurrentProfileRequest(
  requestToken: number,
  currentToken: number,
  cancelled: boolean,
): boolean {
  return !cancelled && requestToken === currentToken;
}
