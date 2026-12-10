import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { Link, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import PrimaryButton from '@/src/components/PrimaryButton';
import { requestPasswordReset } from '@/src/lib/emailAuth';
import { sanitizeNext } from '@/src/lib/authNavigation';
import { useApp } from '@/src/context/AppContext';
import { colors, font, radius, spacing } from '@/src/theme/tokens';

export default function ForgotPassword() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const safeNext = sanitizeNext(next);
  const { showToast } = useApp();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const submit = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { showToast('Enter a valid email address.'); return; }
    setLoading(true);
    try {
      const { error } = await requestPasswordReset(email);
      if (error) throw error;
      setSent(true);
    } catch (e) { showToast(e instanceof Error ? e.message : 'Could not send the reset email.'); }
    finally { setLoading(false); }
  };
  return <SafeAreaView style={styles.container}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>Reset your password</Text>
    <Text style={styles.subtitle}>{sent ? 'If an account exists for that address, you will receive a password reset link.' : 'Enter the email address for your LinQ account. We’ll send you a secure reset link.'}</Text>
    {!sent && <><TextInput value={email} onChangeText={setEmail} placeholder="Email address" autoCapitalize="none" autoComplete="email" keyboardType="email-address" style={styles.input} testID="reset-email" /><PrimaryButton title={loading ? 'Sending…' : 'Send reset link'} disabled={loading} onPress={() => void submit()} testID="reset-submit" /></>}
    <Link href={{ pathname: '/login', params: safeNext ? { next: safeNext } : {} }} style={styles.link}>Back to sign in</Link>
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.md }, title: { color: colors.textPrimary, fontSize: font.size['2xl'], fontWeight: font.weight.bold }, subtitle: { color: colors.textSecondary, fontSize: font.size.base, lineHeight: 22 }, input: { height: 52, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, color: colors.textPrimary, backgroundColor: colors.surface }, link: { color: colors.primary, textAlign: 'center', padding: spacing.sm } });
