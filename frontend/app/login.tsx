import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, KeyboardAvoidingView, Platform, ScrollView, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { sanitizeNext, destinationAfterAuth } from '@/src/lib/authNavigation';
import { useApp } from '@/src/context/AppContext';
import { signInWithPhoneNumber, signOut } from '../src/lib/auth';
import { signInWithProvider } from '../src/lib/oauth';
import { supabase } from '@/src/lib/supabase';
import { ensureUserProfile, saveProfile, userProfileExists } from '../src/services/userProfile';
import { saveSession } from '../src/services/session';
import { loginWithEmail } from '@/src/lib/emailAuth';
import LinqLogo from '@/src/components/LinqLogo';
import Mission1000Banner from '@/src/components/Mission1000Banner';
import PrimaryButton from '@/src/components/PrimaryButton';
import { colors, spacing, font, radius } from '@/src/theme/tokens';

export default function Login() {
  const router = useRouter();
  // The page the gate turned away from, carried through the whole flow.
  const { next, oauthComplete } = useLocalSearchParams<{ next?: string; oauthComplete?: string }>();
  const safeNext = sanitizeNext(next);
  const { setConfirmResult, showToast, fetchUserProfile, setVerifiedAuthUid, setActiveAuthProvider, enterGuestMode } = useApp();
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const oauthCallbackProcessed = useRef(false);
  const valid = phone.replace(/\D/g, '').length >= 10;
  // Phone OTP requires Firebase, which only ships in the native build. Web must
  // never fall back to an unverified stub (see src/lib/auth.web.ts).
  const isWeb = Platform.OS === 'web';
  const isWebDevelopment = isWeb && __DEV__;

  const finishOAuthLogin = async (user: NonNullable<Awaited<ReturnType<typeof signInWithProvider>>>) => {
    await setActiveAuthProvider('supabase');
    try { await signOut(); } catch { /* token selection remains bound to Supabase Auth */ }
    setVerifiedAuthUid(user.id);
    const isReturningRider = await userProfileExists(user.id);
    if (isReturningRider) {
      await saveSession(user.id);
      if (user.email) await saveProfile({ userId: user.id, fields: { email: user.email } });
      await fetchUserProfile(user.id);
      showToast('Welcome back!');
      router.replace(destinationAfterAuth(next));
    } else {
      router.push({
        pathname: '/account-creation',
        params: {
          ...(safeNext ? { next: safeNext } : {}),
          ...(user.email ? { email: user.email } : {}),
          ...(user.user_metadata?.full_name || user.user_metadata?.name
            ? { name: user.user_metadata.full_name || user.user_metadata.name }
            : {}),
        },
      });
    }
  };

  // The browser callback establishes Supabase's session, then returns here so
  // this same rider/profile path handles both web and native authentication.
  useEffect(() => {
    if (!isWeb || oauthComplete !== '1' || oauthCallbackProcessed.current) return;
    oauthCallbackProcessed.current = true;
    router.replace({ pathname: '/login', params: safeNext ? { next: safeNext } : {} });
    setLoading(true);
    void supabase.auth.getSession().then(async ({ data, error }) => {
      if (error) throw error;
      if (!data.session?.user) throw new Error('Sign-in session was not found. Please try again.');
      await finishOAuthLogin(data.session.user);
    }).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : 'Could not complete Google sign-in');
    }).finally(() => {
      setLoading(false);
    });
  }, [isWeb, oauthComplete]);

  const handleSkip = () => {
    enterGuestMode();
    router.replace('/(tabs)/home');
  };

  const handleWebTestLogin = async (overridePhone?: string, overrideName?: string) => {
    if (!isWebDevelopment) {
      showToast('Test sign-in is available only in development.');
      return;
    }
    const rawDigits = (overridePhone || phone).replace(/\D/g, '');
    if (rawDigits.length < 10) {
      showToast('Enter a 10-digit mobile number to sign in');
      return;
    }
    setLoading(true);
    try {
      const cleanPhone = rawDigits.slice(-10);
      const testUid = `usr_${cleanPhone}`;
      const name =
        overrideName ||
        (overridePhone
          ? overridePhone === '9876543210'
            ? 'Arjun (Driver)'
            : 'Priya (Passenger)'
          : 'Rider');

      await ensureUserProfile({
        userId: testUid,
        name,
        phone: cleanPhone,
        avatarUrl:
          'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=160&q=80',
      });

      await setActiveAuthProvider('web-test');
      try {
        await signOut();
        await supabase.auth.signOut();
      } catch { /* test mode remains tokenless even if a stale session cannot be cleared */ }
      await saveSession(testUid);
      await fetchUserProfile(testUid);
      showToast(`Welcome back, ${name}!`);
      router.replace(destinationAfterAuth(next));
    } catch (e: any) {
      showToast(e.message || 'Error signing in on web');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async () => {
    if (!valid) return;
    if (isWebDevelopment) {
      await handleWebTestLogin();
      return;
    }
    if (isWeb) {
      showToast('Phone sign-in is not available on the web. Use Google instead.');
      return;
    }
    try {
      setLoading(true);
      const phoneStr = phone.replace(/\D/g, '');
      const fullPhone = `+91${phoneStr}`;
      // Call the platform-agnostic auth function
      const confirmation = await signInWithPhoneNumber(fullPhone);
      setConfirmResult(confirmation);
      router.push({ pathname: '/otp', params: { phone: fullPhone, ...(safeNext ? { next: safeNext } : {}) } });
    } catch (e: any) {
      showToast(e.message || 'Error sending OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailLogin = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim()) || !password) {
      showToast('Enter a valid email address and password.');
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await loginWithEmail(email, password);
      if (error) throw error;
      if (!data.user) throw new Error('Sign-in did not return an account. Please try again.');
      await setActiveAuthProvider('supabase');
      try { await signOut(); } catch { /* token selection remains bound to Supabase Auth */ }
      setVerifiedAuthUid(data.user.id);
      const returning = await userProfileExists(data.user.id);
      if (returning) {
        await saveSession(data.user.id);
        await fetchUserProfile(data.user.id);
        router.replace(destinationAfterAuth(next));
      } else {
        router.push({ pathname: '/account-creation', params: { ...(safeNext ? { next: safeNext } : {}), email: data.user.email || email.trim() } });
      }
    } catch (e: any) {
      showToast(e?.message || 'Could not sign in with email.');
    } finally { setLoading(false); }
  };

  const handleOAuth = async (provider: 'google' | 'apple') => {
    try {
      setLoading(true);
      const user = await signInWithProvider(provider, safeNext);
      if (!user) return; // Rider cancelled the browser.
      await finishOAuthLogin(user);
    } catch (e: any) {
      showToast(e.message || `Could not sign in with ${provider === 'google' ? 'Google' : 'Apple'}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} testID="login-screen">
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: spacing.xl }} keyboardShouldPersistTaps="handled">
          <View style={styles.top}>
            <LinqLogo size={44} showText={false} />
            <Pressable
              testID="skip-login-button"
              onPress={handleSkip}
              hitSlop={12}
            >
              <Text style={styles.skip}>Skip</Text>
            </Pressable>
          </View>

          <View style={{ flex: 1, justifyContent: 'center', paddingVertical: spacing['2xl'] }}>
            {isWebDevelopment ? (
              <View style={styles.card} testID="web-auth-login">
                <View style={styles.noticeHeader}>
                  <Ionicons name="laptop-outline" size={22} color={colors.primary} />
                  <Text style={styles.noticeTitle}>Local Web Testing Mode</Text>
                </View>
                <Text style={styles.noticeText}>
                  Testing on your laptop browser. Enter any 10-digit number or use the 1-click test profiles below to test the full ride lifecycle.
                </Text>

                <View style={[styles.inputRow, { marginTop: spacing.md }]}>
                  <View style={styles.cc}>
                    <Text style={styles.flag}>🇮🇳</Text>
                    <Text style={styles.ccText}>+91</Text>
                  </View>
                  <TextInput
                    testID="phone-input"
                    value={phone}
                    onChangeText={setPhone}
                    placeholder="Enter test mobile number"
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="phone-pad"
                    style={styles.input}
                    maxLength={10}
                  />
                </View>

                <PrimaryButton
                  testID="web-login-continue"
                  title={loading ? 'Signing in…' : 'Continue to App'}
                  iconRight={loading ? undefined : 'arrow-forward'}
                  disabled={!valid || loading}
                  onPress={() => void handleWebTestLogin()}
                />

                <View style={styles.webQuickRow}>
                  <Pressable
                    style={styles.webQuickBtn}
                    disabled={loading}
                    onPress={() => void handleWebTestLogin('9876543210', 'Arjun (Driver)')}
                  >
                    <Ionicons name="car-outline" size={16} color={colors.primary} />
                    <Text style={styles.webQuickText}>Login as Driver</Text>
                  </Pressable>

                  <Pressable
                    style={styles.webQuickBtn}
                    disabled={loading}
                    onPress={() => void handleWebTestLogin('9123456780', 'Priya (Passenger)')}
                  >
                    <Ionicons name="person-outline" size={16} color={colors.primary} />
                    <Text style={styles.webQuickText}>Login as Passenger</Text>
                  </Pressable>
                </View>
              </View>
            ) : isWeb ? (
              <View style={styles.card} testID="web-auth-login">
                <Text style={styles.title}>Sign in to LinQ</Text>
                <Text style={styles.noticeText}>Use Google to securely sign in to your account.</Text>
              </View>
            ) : (
              <>
                <Image 
                  source={require('@/assets/images/enter phone no. screen.png')} 
                  style={{ width: '100%', height: 180, marginBottom: spacing.xl }} 
                  resizeMode="contain" 
                />
                <View style={styles.card}>
                  <Text style={styles.title}>Enter your phone number to get started</Text>
                  <View style={styles.inputRow}>
                    <View style={styles.cc}>
                      <Text style={styles.flag}>🇮🇳</Text>
                      <Text style={styles.ccText}>+91</Text>
                      <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
                    </View>
                    <TextInput
                      testID="phone-input"
                      value={phone}
                      onChangeText={setPhone}
                      placeholder="Mobile number"
                      placeholderTextColor={colors.textTertiary}
                      keyboardType="phone-pad"
                      style={styles.input}
                      maxLength={10}
                    />
                  </View>
                  <PrimaryButton
                    testID="login-continue-button"
                    title={loading ? "Sending OTP..." : "Continue"}
                    iconRight={loading ? undefined : "arrow-forward"}
                    disabled={!valid || loading}
                    onPress={handleLogin}
                  />
                </View>
              </>
            )}

            <View style={styles.emailCard} testID="email-auth-section">
              <Text style={styles.title}>Continue with email</Text>
              <TextInput
                testID="email-input"
                value={email}
                onChangeText={setEmail}
                placeholder="Email address"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                style={styles.emailInput}
              />
              <TextInput
                testID="password-input"
                value={password}
                onChangeText={setPassword}
                placeholder="Password"
                placeholderTextColor={colors.textTertiary}
                secureTextEntry
                autoComplete="current-password"
                style={styles.emailInput}
              />
              <PrimaryButton title={loading ? 'Signing in…' : 'Sign in'} disabled={loading || !email.trim() || !password} onPress={() => void handleEmailLogin()} testID="email-login-button" />
              <View style={styles.emailLinks}>
                <Link href={{ pathname: '/register', params: safeNext ? { next: safeNext } : {} }} style={styles.emailLink}>Create account</Link>
                <Link href={{ pathname: '/forgot-password', params: safeNext ? { next: safeNext } : {} }} style={styles.emailLink}>Forgot password?</Link>
              </View>
            </View>

            <View style={{ height: spacing.lg }} />

            <Pressable style={styles.socialBtn} testID="continue-google" disabled={loading} onPress={() => handleOAuth('google')}>
              <Ionicons name="logo-google" size={18} color={colors.textPrimary} />
              <Text style={styles.socialText}>Continue with Google</Text>
            </Pressable>
            {/* Continue with Apple is temporarily hidden until the Apple Developer
                Services ID / .p8 key is configured in Supabase. */}

            <Pressable onPress={handleSkip} testID="signin-later">
              <Text style={styles.link}>Skip • Sign in later</Text>
            </Pressable>
          </View>

          <Mission1000Banner />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  skip: { fontSize: font.size.base, color: colors.primary, fontWeight: font.weight.medium },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.lg, backgroundColor: colors.surface },
  emailCard: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.lg, backgroundColor: colors.surface, marginTop: spacing.md, gap: spacing.sm },
  emailInput: { height: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, color: colors.textPrimary, backgroundColor: colors.surfaceSecondary, fontSize: font.size.base },
  emailLinks: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
  emailLink: { color: colors.primary, fontSize: font.size.sm, paddingVertical: spacing.xs },
  title: { fontSize: font.size.base, color: colors.textSecondary, marginBottom: spacing.md },
  noticeHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  noticeTitle: { flex: 1, fontSize: font.size.base, color: colors.textPrimary, fontWeight: font.weight.medium },
  noticeText: { fontSize: font.size.sm, color: colors.textSecondary, lineHeight: 20 },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, marginBottom: spacing.md, backgroundColor: colors.surfaceSecondary },
  cc: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, height: 48, borderRightWidth: 1, borderRightColor: colors.border },
  flag: { fontSize: 16, marginRight: 4 },
  ccText: { fontSize: font.size.base, color: colors.textPrimary, marginRight: 4, fontWeight: font.weight.medium },
  input: { flex: 1, height: 48, paddingHorizontal: spacing.md, color: colors.textPrimary, fontSize: font.size.base },
  socialBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    height: 48, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, marginBottom: spacing.md,
  },
  socialText: { fontSize: font.size.base, color: colors.textPrimary, fontWeight: font.weight.medium },
  link: { textAlign: 'center', color: colors.textSecondary, fontSize: font.size.base, marginTop: spacing.sm },
  webQuickRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  webQuickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSecondary,
  },
  webQuickText: {
    fontSize: font.size.xs,
    fontWeight: font.weight.medium,
    color: colors.primary,
  },
});
