/** Construct the callback from the browser's active origin (localhost or LAN). */
export function getWebOAuthRedirectTo(origin: string): string {
  return new URL('/auth/callback', origin).toString();
}

/** Read Supabase PKCE callback state from its query string. */
export function parsePkceOAuthCallback(url: string):
  | { code: string }
  | { error: string }
  | { missing: true } {
  const parsed = new URL(url);
  const params = new URLSearchParams(parsed.search);
  const error = params.get('error_description') || params.get('error');
  if (error) return { error };
  const code = params.get('code');
  if (code) return { code };
  return { missing: true };
}

const codeExchanges = new Map<string, Promise<unknown>>();

/** Coalesce duplicate callback effects so a one-time PKCE code is exchanged once. */
export function exchangePkceCodeOnce<T>(code: string, exchange: (code: string) => Promise<T>): Promise<T> {
  const existing = codeExchanges.get(code);
  if (existing) return existing as Promise<T>;
  const pending = exchange(code);
  codeExchanges.set(code, pending);
  void pending.catch(() => codeExchanges.delete(code));
  return pending;
}
