import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import LinqLogo from '@/src/components/LinqLogo';
import PrimaryButton from '@/src/components/PrimaryButton';
import { registerWithEmail } from '@/src/lib/emailAuth';
import { saveSession } from '@/src/services/session';
import { userProfileExists } from '@/src/services/userProfile';
import { useApp } from '@/src/context/AppContext';
import { colors, font, radius, spacing } from '@/src/theme/tokens';
import { destinationAfterAuth, sanitizeNext } from '@/src/lib/authNavigation';
import { signOut } from '@/src/lib/auth';

export default function Register() {
  const router = useRouter();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { setVerifiedAuthUid, setActiveAuthProvider, fetchUserProfile, showToast } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const safeNext = sanitizeNext(next);

  const submit = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return showToast('Enter a valid email address.');
    if (password.length < 8) return showToast('Password must be at least 8 characters.');
    if (password !== confirm) return showToast('Passwords do not match.');
    setLoading(true);
    try {
      const { data, error } = await registerWithEmail(email, password);
      console.log("[LINQ EMAIL SIGNUP]", { error: error ? { message: error.message, status: error.status, code: error.code } : null, userCreated: !!data.user, sessionCreated: !!data.session, userId: data.user?.id ?? null });
      if (error) throw error;
      const user = data.user;
      if (!user) throw new Error('Could not create your account. Please try again.');
      if (!data.session) {
        showToast('Check your email to confirm your account, then sign in.');
        router.replace({ pathname: '/login', params: safeNext ? { next: safeNext } : {} });
        return;
      }
      await setActiveAuthProvider('supabase');
      try { await signOut(); } catch { /* token selection remains bound to Supabase Auth */ }
      setVerifiedAuthUid(user.id);
      const exists = await userProfileExists(user.id);
      if (exists) {
        await saveSession(user.id);
        await fetchUserProfile(user.id);
        router.replace(destinationAfterAuth(next));
      } else {
        router.replace({ pathname: '/account-creation', params: { ...(safeNext ? { next: safeNext } : {}), email: user.email ?? email.trim() } });
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not create your account.');
    } finally { setLoading(false); }
  };

  return <SafeAreaView style={styles.container}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <LinqLogo size={44} showText={false} />
    <Text style={styles.title}>Create your LinQ account</Text>
    <Text style={styles.subtitle}>Use your email address and create a password.</Text>
    <TextInput value={email} onChangeText={setEmail} placeholder="Email address" autoCapitalize="none" autoComplete="email" keyboardType="email-address" style={styles.input} testID="register-email" />
    <TextInput value={password} onChangeText={setPassword} placeholder="Password (8 characters minimum)" secureTextEntry autoComplete="new-password" style={styles.input} testID="register-password" />
    <TextInput value={confirm} onChangeText={setConfirm} placeholder="Confirm password" secureTextEntry autoComplete="new-password" style={styles.input} testID="register-confirm-password" />
    <PrimaryButton title={loading ? 'Creating accountâ€¦' : 'Create account'} disabled={loading} onPress={() => void submit()} testID="register-submit" />
    <Link href={{ pathname: '/login', params: safeNext ? { next: safeNext } : {} }} style={styles.link}>Already have an account? Sign in</Link>
    <Pressable onPress={() => router.back()}><Text style={styles.link}>Back</Text></Pressable>
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.md }, title: { color: colors.textPrimary, fontSize: font.size['2xl'], fontWeight: font.weight.bold, marginTop: spacing.xl }, subtitle: { color: colors.textSecondary, fontSize: font.size.base, marginBottom: spacing.md }, input: { height: 52, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, color: colors.textPrimary, backgroundColor: colors.surface }, link: { color: colors.primary, textAlign: 'center', padding: spacing.sm } });

