import { describe, expect, it, vi } from "vitest";
import { isPublicIp, resolvePublicTarget } from "./ssrf";

describe("isPublicIp", () => {
  it("accepts publicly routable IPv4 addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "100.63.255.255", "100.128.0.1", "203.0.114.1"]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });

  it("rejects private, loopback, link-local, reserved, and malformed IPv4 addresses", () => {
    for (const ip of [
      "0.0.0.0",
      "10.0.0.1",
      "10.255.255.255",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.1",
      "192.88.99.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "010.0.0.1",
      "1.2.3",
      "1.2.3.256",
      "evil.example.com",
      "",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });

  it("accepts public IPv6 addresses", () => {
    for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001:81b::200e", "::ffff:8.8.8.8"]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });

  it("rejects local, mapped-private, documentation, transition, and malformed IPv6 addresses", () => {
    for (const ip of [
      "::",
      "::1",
      "fe80::1",
      "fe80::1%eth0",
      "fc00::1",
      "fd12:3456::1",
      "ff02::1",
      "2001:db8::1",
      "2001::1",
      "2002:7f00:1::",
      "3fff::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::ffff:192.168.1.1",
      "::127.0.0.1",
      "1:2:3",
      "gggg::1",
      "[::1]",
      "",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });
});

describe("resolvePublicTarget", () => {
  it("passes when every resolved address is public", async () => {
    const lookup = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ]);
    const result = await resolvePublicTarget("media.example.com", lookup);
    expect(result.ok).toBe(true);
    expect(lookup).toHaveBeenCalledWith("media.example.com");
  });

  it("rejects a hostname if any resolved address is private", async () => {
    const lookup = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ]);
    expect(await resolvePublicTarget("rebind.example.com", lookup)).toEqual({ ok: false, reason: "private" });
  });

  it("reports DNS failures separately from private answers", async () => {
    const failing = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    expect(await resolvePublicTarget("missing.example.com", failing)).toEqual({ ok: false, reason: "dns" });
    expect(await resolvePublicTarget("empty.example.com", async () => [])).toEqual({ ok: false, reason: "dns" });
  });
});
