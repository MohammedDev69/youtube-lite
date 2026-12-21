import { describe, expect, it } from "vitest";
import { DEFAULT_MEDIA_HOSTS, MAX_ALLOWED_HOSTS, getMediaPolicy, parseAllowedHosts } from "./allowed-hosts";
import { getAvailableSamples, MEDIA_SAMPLES } from "./samples";

describe("parseAllowedHosts", () => {
  it("uses the built-in public demo hosts only when the variable is not set", () => {
    expect(parseAllowedHosts(undefined)).toEqual([...DEFAULT_MEDIA_HOSTS]);
    expect(getMediaPolicy({}).usesDefaultHosts).toBe(true);
    expect(getMediaPolicy({}).allowedHosts).toEqual([...DEFAULT_MEDIA_HOSTS]);
  });

  it("treats an empty value as an explicit deny-all configuration", () => {
    expect(parseAllowedHosts("")).toEqual([]);
    expect(parseAllowedHosts("   ,  ")).toEqual([]);
    expect(getMediaPolicy({ MEDIA_ALLOWED_HOSTS: "" })).toEqual({ allowedHosts: [], usesDefaultHosts: false });
  });

  it("normalizes, deduplicates, and keeps valid exact and wildcard hosts", () => {
    expect(parseAllowedHosts(" Media.Example.com , *.cdn.example.com, media.example.com., *.CDN.example.com ")).toEqual([
      "media.example.com",
      "*.cdn.example.com",
    ]);
  });

  it("silently drops invalid entries while keeping valid ones", () => {
    expect(
      parseAllowedHosts("https://evil.com/x.mp4,localhost,127.0.0.1,*.example.com,media.example.com:8443,good.example.com"),
    ).toEqual(["*.example.com", "good.example.com"]);
  });

  it("caps the number of configured hosts", () => {
    const raw = Array.from({ length: MAX_ALLOWED_HOSTS + 10 }, (_, i) => `h${i}.example.com`).join(",");
    expect(parseAllowedHosts(raw)).toHaveLength(MAX_ALLOWED_HOSTS);
  });
});

describe("samples", () => {
  it("only exposes sample links whose hosts are enabled", () => {
    expect(getAvailableSamples(DEFAULT_MEDIA_HOSTS)).toHaveLength(MEDIA_SAMPLES.length);
    expect(getAvailableSamples(["interactive-examples.mdn.mozilla.net"]).map((s) => s.format)).toEqual(["mp4", "webm"]);
    expect(getAvailableSamples([])).toEqual([]);
  });
});
