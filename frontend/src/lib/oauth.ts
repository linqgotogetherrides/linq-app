import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { getActiveAuthProvider } from './authIdentity';
import { persistAuthProvider } from '@/src/services/session';
import { exchangePkceCodeOnce, getWebOAuthRedirectTo, parsePkceOAuthCallback } from './oauthCallback';
export { exchangePkceCodeOnce, getWebOAuthRedirectTo, parsePkceOAuthCallback } from './oauthCallback';

// Required so the auth session promise resolves on iOS when the app returns
// from the system browser.
WebBrowser.maybeCompleteAuthSession();

/** Native callback: `linq` comes from the scheme in app.json. */
export const NATIVE_OAUTH_REDIRECT_TO = Linking.createURL('auth/callback');

type OAuthProvider = 'google' | 'apple';

/**
 * Runs the Supabase OAuth flow for Google or Apple.
 *
 * Returns the Supabase user on success, or `null` when the rider cancelled the
 * browser. Throws on a real failure so the caller can surface a toast.
 */
export async function signInWithProvider(provider: OAuthProvider, next?: string) {
  const redirectTo =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? getWebOAuthRedirectTo(window.location.origin)
      : NATIVE_OAUTH_REDIRECT_TO;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
    },
  });
  if (error) throw error;
  if (!data?.url) throw new Error('Could not start sign-in. Please try again.');

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      if (next) window.sessionStorage.setItem('linq.oauth.next', next);
      else window.sessionStorage.removeItem('linq.oauth.next');
    }
    window.location.assign(data.url);
    return null;
  }

  const result = await WebBrowser.openAuthSessionAsync(data.url, NATIVE_OAUTH_REDIRECT_TO);
  if (result.type !== 'success' || !result.url) return null;

  const callback = parsePkceOAuthCallback(result.url);
  if ('error' in callback) throw new Error(callback.error);
  if ('missing' in callback) throw new Error('Sign-in could not be completed. Please try again.');

  const { data: sessionData, error: sessionError } = await exchangePkceCodeOnce(
    callback.code,
    (code) => supabase.auth.exchangeCodeForSession(code),
  );
  if (sessionError) throw sessionError;
  return sessionData.session?.user ?? null;
}

/** Signs out of Supabase (Google/Apple sessions) as well as Firebase. */
export async function signOutOAuth(): Promise<void> {
  try {
    await supabase.auth.signOut();
  } catch (e) {
    console.log('Supabase signout error:', e);
  } finally {
    // A Supabase sign-out must not leave a marker that restores its old uid.
    // Provider switching marks Firebase first, so that selection is preserved.
    if (getActiveAuthProvider() === 'supabase') {
      await persistAuthProvider(null);
    }
  }
}
