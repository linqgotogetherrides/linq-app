import type { ConfirmationResult } from '@react-native-firebase/auth';

/**
 * TypeScript fallback.
 * Expo selects auth.native.ts on native and auth.web.ts on web.
 */

export const signInWithPhoneNumber = async (
  _phone: string,
): Promise<ConfirmationResult> => {
  throw new Error('Phone sign-in requires a supported platform.');
};

export const signOut = async (): Promise<void> => {};

export const getIdToken = async (
  _forceRefresh = false,
): Promise<string | null> => null;

export const supportsFirebaseIdentity = (): boolean => false;

export const getAuthUserId = async (): Promise<string | null> => null;
