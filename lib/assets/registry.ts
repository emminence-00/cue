/**
 * Short-lived allowlist of asset URLs returned by our own search endpoint.
 *
 * The download endpoint accepts a URL from the browser. Registering exact URLs
 * here keeps that endpoint from being used as a general-purpose proxy (SSRF)
 * while still letting us serve media from any host Openverse indexes.
 * Entries expire, and the map is bounded so it cannot grow without limit.
 */

const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 500;

const approved = new Map<string, number>();

function normalize(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export function allowAssetUrls(urls: Iterable<string>): void {
  const now = Date.now();
  for (const raw of urls) {
    const url = normalize(raw);
    if (!url || !url.startsWith("https://")) continue;
    approved.delete(url);
    approved.set(url, now + TTL_MS);
  }
  while (approved.size > MAX_ENTRIES) {
    const oldest = approved.keys().next().value;
    if (!oldest) break;
    approved.delete(oldest);
  }
}

export function isApprovedAssetUrl(url: string): boolean {
  const key = normalize(url);
  if (!key) return false;
  const expires = approved.get(key);
  if (expires == null) return false;
  if (expires < Date.now()) {
    approved.delete(key);
    return false;
  }
  return true;
}
