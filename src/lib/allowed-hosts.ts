import { normalizeAllowedHostPattern } from "./url-validation";

/**
 * Hosts enabled when MEDIA_ALLOWED_HOSTS is not set at all.
 * They are public, CORS-enabled test sources so the app works out of the box.
 * Set MEDIA_ALLOWED_HOSTS (even to an empty string) to replace or clear them.
 */
export const DEFAULT_MEDIA_HOSTS: readonly string[] = [
  "interactive-examples.mdn.mozilla.net",
  "test-streams.mux.dev",
  "dash.akamaized.net",
];

export const MAX_ALLOWED_HOSTS = 100;

export interface MediaPolicy {
  allowedHosts: string[];
  usesDefaultHosts: boolean;
}

/**
 * Parses a comma-separated allowlist. `undefined` means "not configured" and
 * falls back to DEFAULT_MEDIA_HOSTS. An empty or whitespace-only value denies
 * every host. Invalid entries are ignored.
 */
export function parseAllowedHosts(raw: string | undefined, defaults: readonly string[] = DEFAULT_MEDIA_HOSTS): string[] {
  if (raw === undefined) return [...defaults];

  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw.split(",")) {
    const pattern = normalizeAllowedHostPattern(entry);
    if (!pattern || seen.has(pattern)) continue;
    seen.add(pattern);
    hosts.push(pattern);
    if (hosts.length >= MAX_ALLOWED_HOSTS) break;
  }
  return hosts;
}

export function getMediaPolicy(env: Record<string, string | undefined> = process.env): MediaPolicy {
  const raw = env.MEDIA_ALLOWED_HOSTS;
  return {
    allowedHosts: parseAllowedHosts(raw),
    usesDefaultHosts: raw === undefined,
  };
}
