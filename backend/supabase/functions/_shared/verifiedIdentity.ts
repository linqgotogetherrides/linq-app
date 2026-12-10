import { createClient } from "https://esm.sh/@supabase/supabase-js@2.38.4";
import { resolveBearerSubject } from "./authContract.ts";

/**
 * Supabase Auth validates its own access tokens and configured third-party
 * tokens (Firebase) through the same Auth endpoint. The returned id is the
 * authoritative subject; request body ids are never used here.
 */
export async function resolveVerifiedUserId(req: Request): Promise<string | null> {
  const url = Deno.env.get("SUPABASE_URL")?.trim() ?? "";
  const key = Deno.env.get("SUPABASE_ANON_KEY")?.trim() ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY")?.trim() ?? "";
  if (!url || !key) return null;

  return resolveBearerSubject(req, async (token) => {
    const caller = createClient(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await caller.auth.getUser(token);
    if (error || !data.user?.id) return null;
    return data.user.id;
  });
}
