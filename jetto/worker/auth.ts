// Admin access for /api/admin/*. Locato's admin dashboard mints the token for a signed-in admin
// (server/admin/jettoLink.ts in the game) and opens /admin with it; the page sends it back as a Bearer token.
//   token = "adm." + base64url(JSON {sub, name, exp}) + "." + base64url(HMAC-SHA256(JETTO_ADMIN_SECRET, <payload part>))
// Same format as the promo service's admin tokens, with a different secret. The shared secret is the only link
// between the two apps; Locato's tests/jettoLink.test.ts checks this verifier against the game's minting.

export interface Admin {
  readonly id: string;
  readonly name: string;
}

const enc = new TextEncoder();

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function verifyAdminToken(header: string | null, secret: string | undefined, now = Date.now()): Promise<Admin | null> {
  const token = (header ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!secret || !token.startsWith("adm.")) return null;
  const [, payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  try {
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    // HMAC verification in SubtleCrypto is constant-time.
    if (!(await crypto.subtle.verify("HMAC", key, fromB64url(sig), enc.encode(payload)))) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as { sub?: unknown; name?: unknown; exp?: unknown };
    if (typeof p.exp !== "number" || p.exp * 1000 <= now) return null;
    return { id: String(p.sub ?? "?"), name: String(p.name ?? p.sub ?? "admin") };
  } catch {
    return null;
  }
}
