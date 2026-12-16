import { headers } from "next/headers";

const HOST_RE = /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/i;

function firstHeaderValue(value: string | null | undefined): string {
  return (value ?? "").split(",")[0]?.trim() ?? "";
}

export function resolveBaseUrl(input: {
  configured?: string | null;
  forwardedHost?: string | null;
  host?: string | null;
  forwardedProto?: string | null;
}): string {
  const configured = input.configured?.trim().replace(/\/+$/, "");
  if (configured) return configured;

  const rawHost = firstHeaderValue(input.forwardedHost) || firstHeaderValue(input.host);
  const safeHost = HOST_RE.test(rawHost) ? rawHost : "localhost:3000";

  const rawProto = firstHeaderValue(input.forwardedProto).toLowerCase();
  const safeProto =
    rawProto === "http" || rawProto === "https"
      ? rawProto
      : safeHost.startsWith("localhost") || safeHost.startsWith("[::1]")
        ? "http"
        : "https";

  return `${safeProto}://${safeHost}`;
}

// Public origin of this deployment, for links users paste into other apps.
// AUTH_URL wins when set, so links stay right behind proxies.
export async function getBaseUrl(): Promise<string> {
  const h = await headers();
  return resolveBaseUrl({
    configured: process.env.AUTH_URL,
    forwardedHost: h.get("x-forwarded-host"),
    host: h.get("host"),
    forwardedProto: h.get("x-forwarded-proto"),
  });
}
