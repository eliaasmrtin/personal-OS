import { describe, expect, it } from "vitest";
import { isBlockedHostname, isBlockedIp, validatePublicUrl } from "@/lib/url-security";

describe("url-security SSRF guards", () => {
  it("bloquea IPs privadas, loopback, link-local e IPv4-mapped IPv6", () => {
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("10.0.0.5")).toBe(true);
    expect(isBlockedIp("172.16.0.1")).toBe(true);
    expect(isBlockedIp("172.31.255.254")).toBe(true);
    expect(isBlockedIp("192.168.1.10")).toBe(true);
    expect(isBlockedIp("100.64.0.1")).toBe(true);
    expect(isBlockedIp("169.254.169.254")).toBe(true);
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIp("::ffff:7f00:1")).toBe(true);
    expect(isBlockedIp("fd12:3456::1")).toBe(true);
    expect(isBlockedIp("[fe80::1]")).toBe(true);

    expect(isBlockedIp("1.1.1.1")).toBe(false);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("172.32.0.1")).toBe(false);
    expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
  });

  it("bloquea hostnames internos o locales", () => {
    expect(isBlockedHostname("")).toBe(true);
    expect(isBlockedHostname("localhost")).toBe(true);
    expect(isBlockedHostname("api.localhost")).toBe(true);
    expect(isBlockedHostname("printer.local")).toBe(true);
    expect(isBlockedHostname("metadata.google.internal")).toBe(true);
    expect(isBlockedHostname("192.168.0.1")).toBe(true);

    expect(isBlockedHostname("example.com")).toBe(false);
    expect(isBlockedHostname("1.1.1.1")).toBe(false);
  });

  it("validatePublicUrl rechaza protocolos no permitidos, credenciales e IPs privadas", async () => {
    await expect(validatePublicUrl("not-a-url")).rejects.toThrow();
    await expect(validatePublicUrl("http://1.1.1.1/feed")).rejects.toThrow(/https/i);
    await expect(validatePublicUrl("https://user:pass@1.1.1.1/")).rejects.toThrow(/credenciales/i);
    await expect(validatePublicUrl("https://localhost/api")).rejects.toThrow();
    await expect(validatePublicUrl("https://169.254.169.254/latest")).rejects.toThrow();
    await expect(validatePublicUrl("https://[::ffff:127.0.0.1]/")).rejects.toThrow();

    const okHttps = await validatePublicUrl("https://1.1.1.1/dns-query");
    expect(okHttps.hostname).toBe("1.1.1.1");

    const okHttp = await validatePublicUrl("http://1.1.1.1/", { requireHttps: false });
    expect(okHttp.protocol).toBe("http:");
  });
});
