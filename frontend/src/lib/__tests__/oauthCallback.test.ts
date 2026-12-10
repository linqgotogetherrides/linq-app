import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { exchangePkceCodeOnce, getWebOAuthRedirectTo, parsePkceOAuthCallback } from '../oauthCallback.ts';

const here = dirname(fileURLToPath(import.meta.url));

describe('OAuth web callback', () => {
  test('uses the active localhost or LAN origin without a fixed host', () => {
    assert.equal(getWebOAuthRedirectTo('http://localhost:8082'), 'http://localhost:8082/auth/callback');
    assert.equal(getWebOAuthRedirectTo('http://192.168.1.20:8082'), 'http://192.168.1.20:8082/auth/callback');
  });

  test('extracts PKCE codes and handles OAuth errors without reading fragment credentials', () => {
    assert.deepEqual(
      parsePkceOAuthCallback('http://localhost:8082/auth/callback?code=one-time-code'),
      { code: 'one-time-code' },
    );
    assert.deepEqual(
      parsePkceOAuthCallback('http://localhost:8082/auth/callback?error=access_denied&error_description=Cancelled'),
      { error: 'Cancelled' },
    );
    assert.deepEqual(parsePkceOAuthCallback('http://localhost:8082/auth/callback'), { missing: true });
    assert.deepEqual(
      parsePkceOAuthCallback('http://localhost:8082/auth/callback#access_token=legacy&refresh_token=legacy'),
      { missing: true },
    );
  });

  test('exchanges a successful PKCE callback only once, including duplicate processing', async () => {
    let calls = 0;
    const exchange = async (code: string) => {
      calls += 1;
      return { session: `session:${code}` };
    };
    const [first, duplicate] = await Promise.all([
      exchangePkceCodeOnce('dedupe-test-code', exchange),
      exchangePkceCodeOnce('dedupe-test-code', exchange),
    ]);
    assert.deepEqual(first, { session: 'session:dedupe-test-code' });
    assert.deepEqual(duplicate, first);
    assert.equal(calls, 1);
  });

  test('web redirects the full page while native retains the deep-link browser session', () => {
    const source = readFileSync(join(here, '../oauth.ts'), 'utf8');
    const callbackRoute = readFileSync(join(here, '../../../app/auth/callback.tsx'), 'utf8');
    assert.match(source, /window\.location\.assign\(data\.url\)/);
    assert.match(source, /WebBrowser\.openAuthSessionAsync\(data\.url, NATIVE_OAUTH_REDIRECT_TO\)/);
    assert.match(source, /Linking\.createURL\('auth\/callback'\)/);
    assert.doesNotMatch(source, /openAuthSessionAsync\(data\.url, OAUTH_REDIRECT_TO\)/);
    assert.match(source, /supabase\.auth\.exchangeCodeForSession/);
    assert.match(callbackRoute, /supabase\.auth\.exchangeCodeForSession/);
    assert.match(callbackRoute, /window\.history\.replaceState/);
    const client = readFileSync(join(here, '../supabase.ts'), 'utf8');
    assert.match(client, /flowType:\s*'pkce'/);
  });

  test('does not force Google account selection', () => {
    const source = readFileSync(join(here, '../oauth.ts'), 'utf8');
    assert.doesNotMatch(source, /prompt\s*:\s*['"]select_account['"]/);
  });
});
