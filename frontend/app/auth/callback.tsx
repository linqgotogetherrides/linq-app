import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { supabase } from '@/src/lib/supabase';
import { sanitizeNext } from '@/src/lib/authNavigation';
import { exchangePkceCodeOnce, parsePkceOAuthCallback } from '@/src/lib/oauth';
import { colors } from '@/src/theme/tokens';

export default function AuthCallback() {
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const processing = useRef(false);
  const [message, setMessage] = useState('Completing sign-in…');

  useEffect(() => {
    if (processing.current) return;
    processing.current = true;

    let active = true;
    const complete = async () => {
      const callbackUrl = typeof window !== 'undefined' ? window.location.href : `linq://auth/callback${code ? `?code=${encodeURIComponent(code)}` : ''}`;
      const callback = parsePkceOAuthCallback(callbackUrl);
      if ('error' in callback) throw new Error(callback.error);
      if ('missing' in callback) throw new Error('The sign-in response was incomplete. Please try again.');

      const { data, error } = await exchangePkceCodeOnce(
        callback.code,
        (code) => supabase.auth.exchangeCodeForSession(code),
      );
      if (error) throw error;
      if (!data.session?.user) throw new Error('Could not create a sign-in session. Please try again.');

      // Remove the one-time code and OAuth state from browser history.
      let next: string | undefined;
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', window.location.pathname);
        next = sanitizeNext(window.sessionStorage.getItem('linq.oauth.next'));
        window.sessionStorage.removeItem('linq.oauth.next');
      }
      router.replace({
        pathname: '/login',
        params: { oauthComplete: '1', ...(next ? { next } : {}) },
      });
    };

    void complete().catch((error: unknown) => {
      if (!active) return;
      setMessage(error instanceof Error ? error.message : 'Could not complete sign-in. Please try again.');
    });
    return () => { active = false; };
  }, [router, code]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background }}>
      {message === 'Completing sign-in…' ? <ActivityIndicator color={colors.primary} /> : null}
      <Text accessibilityRole="text" style={{ marginTop: 12, color: colors.textPrimary, textAlign: 'center' }}>{message}</Text>
    </View>
  );
}
