import dns from "node:dns/promises";
import { NetworkError, SsrfError } from "../errors.js";
import {
  DEFAULT_TIMEOUT_MS,
  MAX_REDIRECTS,
  MAX_RESPONSE_BYTES,
  USER_AGENT,
} from "../version.js";
import { isBlockedIp } from "./ip.js";
import { normalizeTarget, resolveRedirect, stripBrackets } from "./url.js";

export type LookupAddress = { address: string; family: number };

export type HttpDeps = {
  lookup: (hostname: string) => Promise<LookupAddress[]>;
  fetch: typeof fetch;
};

export type SafeResponse = {
  url: string;
  status: number;
  headers: Headers;
  body: string;
  bytes: number;
  redirected: boolean;
};

export type SafeFetchOptions = {
  method?: "GET" | "HEAD";
  timeoutMs?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
  userAgent?: string;
};

export const defaultHttpDeps: HttpDeps = {
  lookup: async (hostname) => {
    const results = await dns.lookup(hostname, { all: true });
    return results.map((entry) => ({ address: entry.address, family: entry.family }));
  },
  fetch: globalThis.fetch.bind(globalThis),
};

export async function assertPublicDestination(
  url: URL,
  deps: HttpDeps = defaultHttpDeps,
): Promise<void> {
  const hostname = stripBrackets(url.hostname);
  if (!hostname) {
    throw new SsrfError("URL is missing a hostname.");
  }

  // Re-validate scheme, credentials, hostname, and IP literals on every hop.
  normalizeTarget(url.toString());

  let addresses: LookupAddress[];
  try {
    addresses = await deps.lookup(hostname);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new NetworkError(`DNS lookup failed for ${hostname}: ${message}`);
  }

  if (addresses.length === 0) {
    throw new NetworkError(`DNS lookup returned no addresses for ${hostname}.`);
  }

  for (const entry of addresses) {
    if (isBlockedIp(entry.address)) {
      throw new SsrfError(
        `Blocked address ${entry.address} for host ${hostname} (private, loopback, link-local, CGNAT, multicast, or metadata).`,
      );
    }
  }
}

async function readBodyCapped(
  response: Response,
  maxBytes: number,
): Promise<{ body: string; bytes: number }> {
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new NetworkError(`Response exceeded ${maxBytes} byte limit.`);
    }
    return { body: buffer.toString("utf8"), bytes: buffer.byteLength };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        throw new NetworkError(`Response exceeded ${maxBytes} byte limit.`);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof NetworkError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new NetworkError(`Failed to read response body: ${message}`);
  }

  const body = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
  return { body, bytes: received };
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export async function safeFetch(
  input: string | URL,
  options: SafeFetchOptions = {},
  deps: HttpDeps = defaultHttpDeps,
): Promise<SafeResponse> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const method = options.method ?? "GET";
  let current = normalizeTarget(typeof input === "string" ? input : input.toString());
  let redirected = false;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicDestination(current, deps);

    let response: Response;
    try {
      response = await deps.fetch(current.toString(), {
        method,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "user-agent": options.userAgent ?? USER_AGENT,
          accept: "*/*",
          ...options.headers,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new NetworkError(`Request failed for ${current.toString()}: ${message}`);
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      if (!location) {
        throw new NetworkError(`Redirect from ${current.toString()} missing Location header.`);
      }
      if (hop === MAX_REDIRECTS) {
        throw new NetworkError(`Exceeded maximum of ${MAX_REDIRECTS} redirects.`);
      }
      current = resolveRedirect(current, location);
      redirected = true;
      continue;
    }

    if (method === "HEAD") {
      return {
        url: current.toString(),
        status: response.status,
        headers: response.headers,
        body: "",
        bytes: 0,
        redirected,
      };
    }

    const { body, bytes } = await readBodyCapped(response, maxBytes);
    return {
      url: current.toString(),
      status: response.status,
      headers: response.headers,
      body,
      bytes,
      redirected,
    };
  }

  throw new NetworkError(`Exceeded maximum of ${MAX_REDIRECTS} redirects.`);
}
