// Short-lived tokens that let a signed-in Locato admin use a separate service (the promo Worker, Jetto's admin).
// Each service has its own secret; the token format is the contract:
//   token = "adm." + base64url(JSON {sub, name, exp}) + "." + base64url(HMAC-SHA256(secret, <payload part>))
// Verified by promo/worker/src/auth.ts and jetto/worker/auth.ts (tests/promoToken.test.ts, tests/jettoLink.test.ts).
import { createHmac } from "node:crypto";

export function mintAdminToken(secret: string, admin: { readonly id: string; readonly displayName: string }, now: number, ttlSeconds: number): { token: string; expiresAt: number } {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ sub: admin.id, name: admin.displayName, exp })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return { token: `adm.${payload}.${signature}`, expiresAt: exp * 1000 };
}
