import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import PrimaryButton from '@/src/components/PrimaryButton';
import { supabase } from '@/src/lib/supabase';
import { useApp } from '@/src/context/AppContext';
import { colors, font, radius, spacing } from '@/src/theme/tokens';

export default function ResetPassword() {
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const { showToast } = useApp();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [ready, setReady] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const processing = useRef(false);
  useEffect(() => {
    if (processing.current) return;
    processing.current = true;
    void (async () => {
      try {
        const url = typeof window !== 'undefined' ? new URL(window.location.href) : null;
        const callbackCode = code || url?.searchParams.get('code');
        if (callbackCode) {
          const { error } = await supabase.auth.exchangeCodeForSession(callbackCode);
          if (error) throw error;
          if (typeof window !== 'undefined') window.history.replaceState(null, '', window.location.pathname);
        } else if (typeof window !== 'undefined') {
          const hash = new URLSearchParams(window.location.hash.slice(1));
          const access_token = hash.get('access_token');
          const refresh_token = hash.get('refresh_token');
          if (access_token && refresh_token) {
            const { error } = await supabase.auth.setSession({ access_token, refresh_token });
            if (error) throw error;
            window.history.replaceState(null, '', window.location.pathname);
          }
        }
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw new Error('This reset link is invalid or expired. Request a new one.');
        setReady(true);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Could not open the reset link.';
        setLinkError(message);
        showToast(message);
      }
    })();
  }, [showToast]);
  const submit = async () => {
    if (password.length < 8) { showToast('Password must be at least 8 characters.'); return; }
    if (password !== confirm) { showToast('Passwords do not match.'); return; }
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await supabase.auth.signOut();
      showToast('Password updated. Sign in with your new password.');
      router.replace('/login');
    } catch (e) { showToast(e instanceof Error ? e.message : 'Could not update your password.'); }
    finally { setLoading(false); }
  };
  return <SafeAreaView style={styles.container}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>Choose a new password</Text>
    {!ready ? <Text style={styles.subtitle}>{linkError || 'Checking your secure reset link…'}</Text> : <><TextInput value={password} onChangeText={setPassword} placeholder="New password (8 characters minimum)" secureTextEntry autoComplete="new-password" style={styles.input} testID="new-password" /><TextInput value={confirm} onChangeText={setConfirm} placeholder="Confirm new password" secureTextEntry autoComplete="new-password" style={styles.input} testID="confirm-new-password" /><PrimaryButton title={loading ? 'Updating…' : 'Update password'} disabled={loading} onPress={() => void submit()} testID="update-password" /></>}
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.md }, title: { color: colors.textPrimary, fontSize: font.size['2xl'], fontWeight: font.weight.bold }, subtitle: { color: colors.textSecondary, fontSize: font.size.base }, input: { height: 52, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, color: colors.textPrimary, backgroundColor: colors.surface } });
