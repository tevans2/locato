// The only Jetto code in the game: the admin dashboard's "Jetto" link. Jetto (jetto/, jetto.locato.quest) is a
// separate static site with its own analytics; its /admin page shows them to whoever holds a token signed with
// JETTO_ADMIN_SECRET, which the Jetto Worker shares. The game mints one for a signed-in admin and the browser opens
// Jetto with it in the URL fragment (never sent to a server). The game never calls Jetto itself.
import { mintAdminToken } from "./adminToken";

export interface JettoConfig {
  /** Jetto's origin, e.g. https://jetto.locato.quest. */
  readonly url: string;
  readonly secret: string;
}

/** Long enough to read the dashboard through a working day; the link has to be opened from here again after. */
export const JETTO_TOKEN_TTL_SECONDS = 8 * 60 * 60;

/** JETTO_ADMIN_SECRET turns the link on; JETTO_URL overrides where it points (default the live site). */
export function jettoConfigFromEnv(env: Record<string, string | undefined> = process.env): JettoConfig | null {
  const secret = env.JETTO_ADMIN_SECRET?.trim();
  const url = (env.JETTO_URL?.trim() || "https://jetto.locato.quest").replace(/\/+$/, "");
  return secret ? { url, secret } : null;
}

export function jettoAdminLink(config: JettoConfig, admin: { readonly id: string; readonly displayName: string }, now = Date.now()): { url: string; expiresAt: number } {
  const { token, expiresAt } = mintAdminToken(config.secret, admin, now, JETTO_TOKEN_TTL_SECONDS);
  return { url: `${config.url}/admin#token=${token}`, expiresAt };
}
