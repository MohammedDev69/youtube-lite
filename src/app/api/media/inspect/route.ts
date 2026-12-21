import { getMediaPolicy } from "@/lib/allowed-hosts";
import { createInspectHandler, INSPECT_RATE_LIMIT, INSPECT_RATE_WINDOW_MS } from "@/lib/api/inspect-handler";
import { inspectMediaUrl } from "@/lib/inspect";
import { FixedWindowRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function intFromEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

// Per-process limiter; see docs/SECURITY.md for multi-instance deployments.
const limiter = new FixedWindowRateLimiter(
  intFromEnv(process.env.INSPECT_RATE_LIMIT, INSPECT_RATE_LIMIT, 1, 10_000),
  intFromEnv(process.env.INSPECT_RATE_WINDOW_MS, INSPECT_RATE_WINDOW_MS, 1_000, 3_600_000),
);

export const POST = createInspectHandler({
  rateLimiter: limiter,
  inspect: (url) => inspectMediaUrl(url, { allowedHosts: getMediaPolicy().allowedHosts }),
});
