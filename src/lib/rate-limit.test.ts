import { describe, expect, it } from "vitest";
import { FixedWindowRateLimiter } from "./rate-limit";

describe("FixedWindowRateLimiter", () => {
  it("allows requests up to the limit and rejects the next one", () => {
    const limiter = new FixedWindowRateLimiter(2, 60_000);
    expect(limiter.check("a", 1_000)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
    expect(limiter.check("a", 1_001)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
    expect(limiter.check("a", 1_002)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
  });

  it("resets after the window", () => {
    const limiter = new FixedWindowRateLimiter(1, 10_000);
    expect(limiter.check("a", 5_000).allowed).toBe(true);
    expect(limiter.check("a", 9_999).allowed).toBe(false);
    expect(limiter.check("a", 15_000)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
  });

  it("tracks independent buckets per key", () => {
    const limiter = new FixedWindowRateLimiter(1, 60_000);
    expect(limiter.check("a", 0).allowed).toBe(true);
    expect(limiter.check("b", 0).allowed).toBe(true);
    expect(limiter.check("a", 0).allowed).toBe(false);
    expect(limiter.check("b", 0).allowed).toBe(false);
  });

  it("computes a whole-second Retry-After value", () => {
    const limiter = new FixedWindowRateLimiter(1, 60_000);
    limiter.check("a", 1_000);
    expect(limiter.check("a", 10_500).retryAfterSeconds).toBe(51);
    expect(limiter.check("a", 60_999).retryAfterSeconds).toBe(1);
  });

  it("caps memory by pruning expired entries and evicting when active keys exceed the cap", () => {
    const limiter = new FixedWindowRateLimiter(5, 1_000, 2);
    expect(limiter.check("a", 0).allowed).toBe(true);
    expect(limiter.check("b", 0).allowed).toBe(true);
    // Third active key pushes past the cap; oldest key is evicted and starts a fresh bucket.
    expect(limiter.check("c", 0).allowed).toBe(true);
    expect(limiter.check("a", 0)).toEqual({ allowed: true, remaining: 4, retryAfterSeconds: 0 });
  });
});
