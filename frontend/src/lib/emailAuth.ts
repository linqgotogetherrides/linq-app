import * as Linking from 'expo-linking';
import { Platform } from 'react-native';
import { supabase } from '@/src/lib/supabase';

export async function registerWithEmail(email: string, password: string) {
  const emailRedirectTo = Platform.OS === 'web' && typeof window !== 'undefined'
    ? `${window.location.origin}/auth/callback`
    : Linking.createURL('auth/callback');
  return supabase.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { emailRedirectTo },
  });
}

export async function loginWithEmail(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
}

export async function requestPasswordReset(email: string) {
  const redirectTo = Platform.OS === 'web' && typeof window !== 'undefined'
    ? `${window.location.origin}/auth/reset-password`
    : Linking.createURL('auth/reset-password');
  return supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo });
}
