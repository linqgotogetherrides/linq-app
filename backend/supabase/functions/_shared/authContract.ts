/** Pure request-auth helpers shared with the Node regression tests. */
export function bearerToken(req: Request): string | null {
  const header = req.headers.get("Authorization")?.trim() ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/** Return a verified subject only; all verifier errors fail closed. */
export async function resolveBearerSubject(
  req: Request,
  verify: (token: string) => Promise<string | null>,
): Promise<string | null> {
  const token = bearerToken(req);
  if (!token) return null;
  try {
    const subject = await verify(token);
    return typeof subject === "string" && subject.trim() ? subject.trim() : null;
  } catch {
    return null;
  }
}

/** Optional client IDs may confirm the verified identity, never choose it. */
export function identityMismatch(requested: unknown, verifiedId: string): boolean {
  if (requested == null) return false;
  return typeof requested !== "string" || requested.trim() !== verifiedId;
}

/** Background SOS location is the sole allowed anon-bearer fallback. */
export function hasMatchingAnonBearer(req: Request): boolean {
  const token = bearerToken(req);
  const apiKey = req.headers.get("apikey")?.trim() ?? "";
  return Boolean(token && apiKey && token === apiKey);
}
