import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LEGACY_WEB_UID_PREFIX,
  isLegacyWebSession,
  resolveSessionProvider,
  selectProviderToken,
} from '../authIdentity.ts';

const here = dirname(fileURLToPath(import.meta.url));

describe('legacy web identities', () => {
  test('rejects every id minted by the retired phone stub', () => {
    assert.equal(LEGACY_WEB_UID_PREFIX, 'web-uid-');
    assert.equal(isLegacyWebSession('web-uid-+919876543210'), true);
    assert.equal(isLegacyWebSession('web-uid-9876543210'), true);
    assert.equal(isLegacyWebSession('web-uid-'), true);
  });

  test('accepts real Firebase and Supabase identities', () => {
    // Firebase phone-auth uids are opaque base-62 strings, not phone numbers.
    assert.equal(isLegacyWebSession('kR3nQ8pWv2a1XyZ4tU7mB6cD9eF0'), false);
    // Supabase OAuth users use UUIDs.
    assert.equal(isLegacyWebSession('f47ac10b-58cc-4372-a567-0e02b2c3d479'), false);
  });

  test('treats null and undefined as no session', () => {
    assert.equal(isLegacyWebSession(null), false);
    assert.equal(isLegacyWebSession(undefined), false);
    assert.equal(isLegacyWebSession(''), false);
  });

  test('web phone auth fails closed instead of minting an identity', () => {
    const source = readFileSync(join(here, '../auth.web.ts'), 'utf8');
    // The only acceptable web phone implementation throws.
    assert.match(source, /Phone sign-in is not available on the web/);
    // Guard against the old stub returning a ConfirmationResult that accepts
    // any code and encodes the phone number into the uid.
    assert.doesNotMatch(source, /confirm:\s*async/);
    assert.doesNotMatch(source, /web-uid-\$\{/);
  });
});

describe('active provider selection', () => {
  test('uses only the token from the selected provider', () => {
    const tokens = { firebase: 'firebase-token', supabase: 'supabase-token' };
    assert.equal(selectProviderToken('firebase', tokens), 'firebase-token');
    assert.equal(selectProviderToken('supabase', tokens), 'supabase-token');
    assert.equal(selectProviderToken('guest', tokens), null);
    assert.equal(selectProviderToken('web-test', tokens), null);
    assert.equal(selectProviderToken(null, tokens), null);
  });
});

describe('provider-bound session restoration', () => {
  const firebaseId = 'firebase-user-123';
  const supabaseId = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

  test('restores only the marked provider when its uid matches the cached uid', () => {
    assert.equal(resolveSessionProvider({
      marker: 'firebase', cachedUserId: firebaseId,
      firebaseUserId: firebaseId, supabaseUserId: supabaseId,
    }), 'firebase');
    assert.equal(resolveSessionProvider({
      marker: 'supabase', cachedUserId: supabaseId,
      firebaseUserId: firebaseId, supabaseUserId: supabaseId,
    }), 'supabase');
  });

  test('refuses a stale or mismatched provider session', () => {
    assert.equal(resolveSessionProvider({
      marker: 'supabase', cachedUserId: firebaseId,
      firebaseUserId: firebaseId, supabaseUserId: supabaseId,
    }), null);
    assert.equal(resolveSessionProvider({
      marker: 'firebase', cachedUserId: firebaseId,
      firebaseUserId: null, supabaseUserId: supabaseId,
    }), null);
  });

  test('backfills a missing marker only for one exact live-session match', () => {
    assert.equal(resolveSessionProvider({
      marker: null, cachedUserId: firebaseId,
      firebaseUserId: firebaseId, supabaseUserId: supabaseId,
    }), 'firebase');
    assert.equal(resolveSessionProvider({
      marker: null, cachedUserId: supabaseId,
      firebaseUserId: firebaseId, supabaseUserId: supabaseId,
    }), 'supabase');
    assert.equal(resolveSessionProvider({
      marker: null, cachedUserId: firebaseId,
      firebaseUserId: firebaseId, supabaseUserId: firebaseId,
    }), null);
  });

  test('never restores synthetic web test identities', () => {
    assert.equal(resolveSessionProvider({
      marker: null, cachedUserId: 'usr_9876543210',
      firebaseUserId: null, supabaseUserId: null,
    }), null);
  });
});
