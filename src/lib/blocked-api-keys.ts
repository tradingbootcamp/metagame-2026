/**
 * API keys refused before anything touches the database, as their stored
 * hashes (`apikey.key`). Checking a key's status means reading it from Neon,
 * and every read wakes the compute, so a script still polling with a dead key
 * would keep the database awake. Also disable the key in /backstage/api-keys.
 */
const BLOCKED_KEY_HASHES = new Set([
  "f529tQy6AKcPUjP1O7hfjXurZTc16atxBLGdpZupTBg", // Hubs-flyer-sync
  "a_sqpBA6Bt6o4jLYLrC0X0qJ6EofFNlOe1R57jsvYOI", // vip invites
]);

/** Better Auth's key hash: SHA-256, base64url without padding. */
async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Buffer.from(digest).toString("base64url");
}

export async function isBlockedApiKey(key: string): Promise<boolean> {
  return BLOCKED_KEY_HASHES.has(await hashKey(key));
}
