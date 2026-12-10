import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { createClient } from '@supabase/supabase-js';

import { getIdToken } from '@/src/lib/auth';
import { getActiveAuthProvider } from '@/src/lib/authIdentity';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const authStorage =
  Platform.OS === 'web' && typeof window !== 'undefined'
    ? window.localStorage
    : AsyncStorage;
// Accept both names: Supabase renamed the public key to "publishable", while
// existing LinQ builds and CI secrets still use the older anon-key name.
const supabaseAnonKey =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  '';

/**
 * The REST client is also used by Firebase phone users. Supabase's auth
 * `accessToken` option replaces the `auth` API, so use a narrowly scoped fetch
 * adapter for PostgREST requests and keep the normal Auth client intact.
 * Firebase tokens are sent only while Firebase is the selected provider;
 * Supabase Auth requests retain the SDK-managed bearer token, and guest/test
 * calls remain anonymous.
 */
const providerAwareFetch: typeof fetch = async (input, init) => {
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const isPostgrestRequest = /\/rest\/v1(?:\/|\?|$)/.test(requestUrl);
  if (isPostgrestRequest && getActiveAuthProvider() === 'firebase') {
    const firebaseToken = await getIdToken();
    if (firebaseToken) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set('Authorization', `Bearer ${firebaseToken}`);
      return fetch(input, { ...init, headers });
    }
  }
  return fetch(input, init);
};

const getProviderAccessToken = async (): Promise<string | null> => {
  const provider = getActiveAuthProvider();
  if (provider === 'firebase') return getIdToken();
  if (provider !== 'supabase') return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
};

/**
 * EXPO_PUBLIC_* values are inlined at build time, so a build made without them
 * produces a bundle that cannot reach the database. That surfaced as an
 * unhelpful "failed to fetch" rather than anything pointing at the cause, which
 * is an expensive way to learn that a CI or Vercel project is missing its
 * environment. See .env.example for the full list.
 */
if (!supabaseUrl || !supabaseAnonKey) {
  const missing = [
    !supabaseUrl ? 'EXPO_PUBLIC_SUPABASE_URL' : null,
    !supabaseAnonKey
      ? 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY or EXPO_PUBLIC_SUPABASE_ANON_KEY'
      : null,
  ].filter(Boolean);
  console.error(
    `[Supabase] Missing ${missing.join(' and ')}. The app cannot reach the database. ` +
      'Set these in the environment that built this bundle; see frontend/.env.example.',
  );
}

/**
 * The main client. It keeps the anon/publishable key as `apikey` and is used
 * for REST/realtime and, critically, for Google/Apple sign-in via
 * `supabase.auth`. LinQ does NOT migrate Firebase users to Supabase Auth, so this
 * client must keep its auth surface intact — that is why it does NOT take the
 * custom `accessToken` option (setting it replaces `supabase.auth` with a Proxy
 * that throws, which would break OAuth sign-in).
 */
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: providerAwareFetch },
  realtime: { accessToken: getProviderAccessToken },
  auth: {
    storage: authStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    // Callback handling is explicit: web and native exchange the PKCE code.
    flowType: 'pkce',
  },
});

/**
 * A dedicated client for Edge Function calls.
 *
 * LinQ uses Firebase Phone OTP and Supabase email/OAuth. The `accessToken`
 * callback makes every `functions.invoke()` send the active provider identity
 * as the Authorization bearer:
 *
 *   1. the Firebase ID token only when Firebase Phone OTP is active, or
 *   2. the Supabase access token only when Supabase Auth is active.
 *
 * Guest and web development test identities return null. Tokens from an
 * inactive provider are never used as a fallback.
 *
 * The Firebase ID token is read live from getAuth().currentUser and is never
 * persisted to AsyncStorage. For Supabase to accept it, the HOSTED project must
 * have Firebase Third-Party Auth enabled in the dashboard; see
 * backend/supabase/config.toml for the local equivalent.
 *
 * Keeping this separate from `supabase` means REST/realtime and OAuth sign-in
 * are completely unaffected by the token callback.
 */
export const supabaseFunctions = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: authStorage,
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
  accessToken: async () => {
    const provider = getActiveAuthProvider();
    if (provider === 'firebase') return getIdToken();
    if (provider !== 'supabase') return null;
    try {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    } catch { return null; }
  },
});
