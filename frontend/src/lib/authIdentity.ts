/**
 * Identity rules shared by the session cache and the auth gate.
 *
 * The retired web phone stub minted ids shaped `web-uid-<phone>` from whatever
 * number a visitor typed. No server ever verified them, so they are never a
 * valid signed-in identity — not on restore, and not when writing a session.
 */

export const LEGACY_WEB_UID_PREFIX = 'web-uid-';
export const TEST_UID_PREFIX = 'usr_';

/** Provider which issued the current, verified account identity. */
export type AuthProvider = 'firebase' | 'supabase';
export type ActiveAuthProvider = AuthProvider | 'guest' | 'web-test' | null;

// Synchronous in-memory selection is used by the Edge Functions token callback.
// The persisted marker is restored only after it matches a provider session.
let activeAuthProvider: ActiveAuthProvider = null;

export function setActiveAuthProvider(provider: ActiveAuthProvider): void {
  activeAuthProvider = provider;
}

export function getActiveAuthProvider(): ActiveAuthProvider {
  return activeAuthProvider;
}

/** Pick only the selected provider's token; never fall through to another one. */
export function selectProviderToken(
  provider: ActiveAuthProvider,
  tokens: { firebase?: string | null; supabase?: string | null },
): string | null {
  if (provider === 'firebase') return tokens.firebase ?? null;
  if (provider === 'supabase') return tokens.supabase ?? null;
  return null;
}

/**
 * Resolve a cached account against live provider sessions. When upgrading an
 * older install without a marker, infer one only if exactly one live session
 * matches the cached uid; callers then persist that marker before restoring.
 */
export function resolveSessionProvider(input: {
  marker: AuthProvider | null;
  cachedUserId: string | null;
  firebaseUserId: string | null;
  supabaseUserId: string | null;
}): AuthProvider | null {
  const { marker, cachedUserId, firebaseUserId, supabaseUserId } = input;
  if (!cachedUserId || isLegacyWebSession(cachedUserId)) return null;

  if (marker === 'firebase') return firebaseUserId === cachedUserId ? 'firebase' : null;
  if (marker === 'supabase') return supabaseUserId === cachedUserId ? 'supabase' : null;

  const firebaseMatches = firebaseUserId === cachedUserId;
  const supabaseMatches = supabaseUserId === cachedUserId;
  if (firebaseMatches === supabaseMatches) return null;
  return firebaseMatches ? 'firebase' : 'supabase';
}

export function isLegacyWebSession(userId: string | null | undefined): boolean {
  return typeof userId === 'string' &&
    (userId.startsWith(LEGACY_WEB_UID_PREFIX) || userId.startsWith(TEST_UID_PREFIX));
}
