import { SsrfError } from "../errors.js";
import { isBlockedHostname, isBlockedIp, looksLikeNonCanonicalIp } from "./ip.js";
import net from "node:net";

export function normalizeTarget(input: string): URL {
  const raw = input.trim();
  if (!raw) {
    throw new SsrfError("A domain or URL is required.");
  }

  let candidate = raw;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new SsrfError(`Invalid URL: ${input}`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfError(`Only http: and https: URLs are allowed (got ${url.protocol}).`);
  }

  if (url.username || url.password) {
    throw new SsrfError("URLs with embedded credentials are not allowed.");
  }

  const hostname = stripBrackets(url.hostname);
  if (!hostname) {
    throw new SsrfError("URL is missing a hostname.");
  }

  if (looksLikeNonCanonicalIp(hostname)) {
    throw new SsrfError(`Non-canonical IP literal is not allowed: ${hostname}`);
  }

  if (isBlockedHostname(hostname)) {
    throw new SsrfError(`Blocked hostname: ${hostname}`);
  }

  if (net.isIP(hostname) && isBlockedIp(hostname)) {
    throw new SsrfError(`Blocked IP literal: ${hostname}`);
  }

  return url;
}

export function originOf(url: URL): string {
  return `${url.protocol}//${url.host}`;
}

export function stripBrackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

export function resolveRedirect(current: URL, location: string): URL {
  let next: URL;
  try {
    next = new URL(location, current);
  } catch {
    throw new SsrfError(`Invalid redirect Location: ${location}`);
  }
  return normalizeTarget(next.toString());
}
