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

/** Longest `page` input accepted, in characters. */
export const MAX_PAGE_INPUT = 2_048;

/**
 * The page to audit: a path such as `/pricing`, or a full URL on the same site as `site`. Every safety
 * rule for a domain applies (scheme, credentials, port, blocked hosts and IPs). A different scheme, host, or port
 * than the site is refused, so a page can never point the audit at another host. The fragment is dropped.
 */
export function resolvePageUrl(site: URL, page: string): URL {
  const raw = page.trim();
  if (!raw) throw new SsrfError("page is empty. Pass a path such as /pricing or a full URL on the same site.");
  if (raw.length > MAX_PAGE_INPUT) {
    throw new SsrfError(`page is too long (over ${MAX_PAGE_INPUT} characters).`);
  }
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) {
    throw new SsrfError("page has a control character or a backslash.");
  }
  const origin = `${site.protocol}//${site.host}`;
  let url: URL;
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    try {
      url = new URL(raw, `${origin}/`);
    } catch {
      throw new SsrfError(`Invalid page: ${raw}`);
    }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    url = normalizeTarget(raw);
  } else {
    throw new SsrfError("page must be a path that starts with / or a full http(s) URL on the same site.");
  }
  url = normalizeTarget(url.toString());
  if (url.protocol !== site.protocol || siteHostKey(url) !== siteHostKey(site)) {
    throw new SsrfError(
      `page must be on the same site as url (${origin}). To audit another site, pass it as url.`,
    );
  }
  url.hash = "";
  if (url.toString().length > MAX_PAGE_INPUT + origin.length) {
    throw new SsrfError(`page is too long (over ${MAX_PAGE_INPUT} characters).`);
  }
  return url;
}

function siteHostKey(url: URL): string {
  return `${stripBrackets(url.hostname).replace(/\.+$/, "").toLowerCase()}:${url.port}`;
}
