import { safeEqual } from "@/lib/secrets";

export const STRAVA_OAUTH_STATE_COOKIE = "strava_oauth_state";
export const STRAVA_OAUTH_CALLBACK_PATH = "/api/strava/callback";

// Binds the OAuth CSRF state nonce to the signed-in user so a cookie from one
// account cannot be replayed after switching accounts in the same browser.
export function encodeStravaStateCookie(userId: string, state: string): string {
  return `${userId}:${state}`;
}

export function verifyStravaStateCookie(
  cookieValue: string | undefined,
  userId: string,
  state: string | null
): boolean {
  if (!cookieValue || !userId || !state) return false;
  return safeEqual(cookieValue, encodeStravaStateCookie(userId, state));
}
