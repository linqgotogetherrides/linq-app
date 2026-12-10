import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  isLegacyWebSession,
  setActiveAuthProvider,
  type ActiveAuthProvider,
  type AuthProvider,
} from '@/src/lib/authIdentity';

/**
 * Remembers who is signed in.
 *
 * Without this the app has no session at all: `user` starts null on every cold
 * launch, so a returning rider is bounced through the whole signup flow again.
 * Native Firebase persists its own session, but nothing in the app ever read
 * `currentUser` back, so the uid is stored here too and both platforms behave
 * the same way.
 *
 * This is a convenience cache, not a credential. Everything that matters is
 * authorised server-side against the id the caller proves it controls, so
 * clearing this only means signing in again.
 */

const SESSION_KEY = 'linq.session.uid';
const PROVIDER_KEY = 'linq.session.provider';

export async function readAuthProvider(): Promise<AuthProvider | null> {
  try {
    const value = await AsyncStorage.getItem(PROVIDER_KEY);
    return value === 'firebase' || value === 'supabase' ? value : null;
  } catch {
    return null;
  }
}

/** Persist a real provider selection, or keep guest/test identities ephemeral. */
export async function persistAuthProvider(provider: ActiveAuthProvider): Promise<void> {
  setActiveAuthProvider(provider);
  try {
    if (provider === 'firebase' || provider === 'supabase') {
      await AsyncStorage.setItem(PROVIDER_KEY, provider);
    } else {
      await AsyncStorage.removeItem(PROVIDER_KEY);
      await AsyncStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // The in-memory selection remains authoritative until the next launch.
  }
}

export async function saveSession(userId: string): Promise<void> {
  if (isLegacyWebSession(userId)) {
    console.warn('[session] Refusing to persist a synthetic web identity.');
    return;
  }
  try {
    await AsyncStorage.setItem(SESSION_KEY, userId);
  } catch {
    // A failed write only costs the rider a re-login next launch.
  }
}

export async function readSession(): Promise<string | null> {
  try {
    const value = await AsyncStorage.getItem(SESSION_KEY);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  setActiveAuthProvider(null);
  try {
    await AsyncStorage.multiRemove([SESSION_KEY, PROVIDER_KEY]);
  } catch {
    // Nothing to do; the next successful sign-in overwrites it.
  }
}


const GUEST_KEY = 'linq.session.guest';

export async function saveGuestMode(): Promise<void> {
  try {
    await AsyncStorage.setItem(GUEST_KEY, 'true');
  } catch {
    // Guest preference is local convenience state.
  }
}

export async function clearGuestMode(): Promise<void> {
  try {
    await AsyncStorage.removeItem(GUEST_KEY);
  } catch {
    // Nothing to clear.
  }
}

export async function readGuestMode(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(GUEST_KEY)) === 'true';
  } catch {
    return false;
  }
}
