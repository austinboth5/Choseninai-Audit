import { describe, expect, it } from "vitest";
import { isBlockedIp, isBlockedIPv4, isBlockedIPv6 } from "../src/net/ip.js";
import { normalizeTarget } from "../src/net/url.js";

describe("IPv4 SSRF blocking", () => {
  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "127.255.255.255",
    "169.254.169.254",
    "169.254.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
  ])("blocks %s", (ip) => {
    expect(isBlockedIPv4(ip)).toBe(true);
    expect(isBlockedIp(ip)).toBe(true);
  });

  it("allows a public IPv4 address", () => {
    expect(isBlockedIPv4("93.184.216.34")).toBe(false);
    expect(isBlockedIPv4("1.1.1.1")).toBe(false);
  });
});

describe("IPv6 SSRF blocking", () => {
  it.each([
    "::",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "2002:7f00:1::",
    "64:ff9b::7f00:1",
    "64:ff9b:1::1",
    "::ffff:0:7f00:1",
    "2001:0:4136:e378::1",
    "100::1",
  ])("blocks %s", (ip) => {
    expect(isBlockedIPv6(ip)).toBe(true);
    expect(isBlockedIp(ip)).toBe(true);
  });

  it("allows a public IPv6 address", () => {
    expect(isBlockedIPv6("2001:4860:4860::8888")).toBe(false);
  });
});

describe("URL normalization and IP literals", () => {
  it("normalizes bare domains to https", () => {
    expect(normalizeTarget("example.com").toString()).toBe("https://example.com/");
  });

  it("rejects non-http schemes", () => {
    expect(() => normalizeTarget("file:///etc/passwd")).toThrow(/http/);
    expect(() => normalizeTarget("ftp://example.com")).toThrow(/http/);
  });

  it("rejects private IP literals", () => {
    expect(() => normalizeTarget("http://127.0.0.1/")).toThrow(/Blocked IP/);
    expect(() => normalizeTarget("http://169.254.169.254/")).toThrow(/Blocked IP/);
    expect(() => normalizeTarget("http://[::1]/")).toThrow(/Blocked IP/);
    expect(() => normalizeTarget("http://[::ffff:127.0.0.1]/")).toThrow(/Blocked IP/);
  });

  it("rejects localhost hostnames", () => {
    expect(() => normalizeTarget("http://localhost/")).toThrow(/Blocked hostname/);
  });

  it("rejects blocked names with several trailing dots and reverse-DNS .arpa names", () => {
    expect(() => normalizeTarget("http://localhost../")).toThrow(/Blocked hostname/);
    expect(() => normalizeTarget("http://metadata.google.internal.../")).toThrow(/Blocked hostname/);
    expect(() => normalizeTarget("http://1.0.0.127.in-addr.arpa/")).toThrow(/Blocked hostname/);
    expect(() => normalizeTarget("http://router.home.arpa/")).toThrow(/Blocked hostname/);
    expect(normalizeTarget("example.com.").hostname).toBe("example.com.");
  });
});
