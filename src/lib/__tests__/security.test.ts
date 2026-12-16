import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { resolveBaseUrl } from "@/lib/base-url";
import { coachErrorMessage } from "@/lib/coach-key";
import { cronAuthorized } from "@/lib/cron-auth";
import { encodeStravaStateCookie, verifyStravaStateCookie } from "@/lib/strava-state";
import { isValidIsoDate } from "@/lib/time";

describe("resolveBaseUrl", () => {
  it("prefers configured AUTH_URL and strips trailing slashes", () => {
    expect(
      resolveBaseUrl({
        configured: "https://fitlog.example.com///",
        forwardedHost: "evil.example",
        forwardedProto: "http",
      })
    ).toBe("https://fitlog.example.com");
  });

  it("uses valid forwarded host and proto", () => {
    expect(
      resolveBaseUrl({
        forwardedHost: "app.example.com, proxy.internal",
        forwardedProto: "https, http",
      })
    ).toBe("https://app.example.com");
  });

  it("accepts bracketed IPv6 literal hosts", () => {
    expect(
      resolveBaseUrl({
        host: "[::1]:3000",
      })
    ).toBe("http://[::1]:3000");
    expect(
      resolveBaseUrl({
        forwardedHost: "[2001:db8::1]:8443",
        forwardedProto: "https",
      })
    ).toBe("https://[2001:db8::1]:8443");
  });

  it("falls back safely when host or proto headers are poisoned", () => {
    expect(
      resolveBaseUrl({
        forwardedHost: "evil.example/path",
        forwardedProto: "javascript",
      })
    ).toBe("http://localhost:3000");
    expect(
      resolveBaseUrl({
        host: "user@evil.example",
        forwardedProto: "https",
      })
    ).toBe("https://localhost:3000");
  });
});

describe("Strava OAuth state cookie", () => {
  it("verifies only when both userId and state match", () => {
    const cookie = encodeStravaStateCookie("user-1", "nonce-abc");
    expect(verifyStravaStateCookie(cookie, "user-1", "nonce-abc")).toBe(true);
    expect(verifyStravaStateCookie(cookie, "user-2", "nonce-abc")).toBe(false);
    expect(verifyStravaStateCookie(cookie, "user-1", "nonce-xyz")).toBe(false);
    expect(verifyStravaStateCookie(undefined, "user-1", "nonce-abc")).toBe(false);
    expect(verifyStravaStateCookie(cookie, "user-1", null)).toBe(false);
  });
});

describe("cronAuthorized", () => {
  const original = process.env.CRON_SECRET;
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it("fails closed when CRON_SECRET is missing or too short", () => {
    delete process.env.CRON_SECRET;
    expect(cronAuthorized(new Request("http://localhost/api/cron/sync"))).toBe(false);
    process.env.CRON_SECRET = "too-short";
    expect(
      cronAuthorized(
        new Request("http://localhost/api/cron/sync", {
          headers: { authorization: "Bearer too-short" },
        })
      )
    ).toBe(false);
  });

  it("authorizes only an exact Bearer match", () => {
    process.env.CRON_SECRET = "a".repeat(32);
    expect(
      cronAuthorized(
        new Request("http://localhost/api/cron/sync", {
          headers: { authorization: `Bearer ${"a".repeat(32)}` },
        })
      )
    ).toBe(true);
    expect(
      cronAuthorized(
        new Request("http://localhost/api/cron/sync", {
          headers: { authorization: `Bearer ${"b".repeat(32)}` },
        })
      )
    ).toBe(false);
  });
});

describe("coachErrorMessage", () => {
  it("gives key-specific errors only for the user's own key", () => {
    const authErr = Object.assign(new Error("invalid key"), { status: 401 });
    expect(coachErrorMessage(authErr, true)).toContain("Your Claude key");
    expect(coachErrorMessage(authErr, false)).not.toContain("Your Claude key");

    const creditErr = new Error("Your credit balance is too low");
    expect(coachErrorMessage(creditErr, true)).toContain("console.anthropic.com");
    expect(coachErrorMessage(creditErr, false)).not.toContain("console.anthropic.com");
  });
});

describe("isValidIsoDate", () => {
  it("accepts real calendar dates including leap days", () => {
    expect(isValidIsoDate("2026-11-14")).toBe(true);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
  });

  it("rejects impossible calendar dates and bad formats", () => {
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2026-02-31")).toBe(false);
    expect(isValidIsoDate("2026-99-99")).toBe(false);
    expect(isValidIsoDate("2026-1-1")).toBe(false);
    expect(isValidIsoDate("")).toBe(false);
  });
});
