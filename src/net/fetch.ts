import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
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
  /** The body was cut at the size cap, so the page may be missing its end. */
  truncated: boolean;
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

export async function resolveValidatedAddresses(
  url: URL,
  deps: HttpDeps = defaultHttpDeps,
): Promise<LookupAddress[]> {
  const hostname = stripBrackets(url.hostname);
  if (!hostname) {
    throw new SsrfError("URL is missing a hostname.");
  }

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

  return addresses;
}

export async function assertPublicDestination(
  url: URL,
  deps: HttpDeps = defaultHttpDeps,
): Promise<void> {
  await resolveValidatedAddresses(url, deps);
}

export function createPinnedLookup(pinned: LookupAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (isBlockedIp(pinned.address)) {
      const error = new SsrfError(`Blocked pinned address ${pinned.address}.`);
      callback(error, "", 4);
      return;
    }
    if (typeof options === "object" && options?.all) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}

function headersFromNode(raw: http.IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

function destroyStream(stream: http.IncomingMessage | null | undefined): void {
  if (!stream) return;
  stream.resume();
  stream.destroy();
}

export async function pinnedRequest(
  url: URL,
  addresses: LookupAddress[],
  options: SafeFetchOptions = {},
): Promise<Response> {
  const pinned = addresses[0];
  if (!pinned) {
    throw new NetworkError(`No validated address available for ${url.hostname}.`);
  }
  if (isBlockedIp(pinned.address)) {
    throw new SsrfError(`Blocked pinned address ${pinned.address}.`);
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const method = options.method ?? "GET";
  const hostname = stripBrackets(url.hostname);
  const lib = url.protocol === "https:" ? https : http;
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;

  return await new Promise<Response>((resolve, reject) => {
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname,
        servername: url.protocol === "https:" ? hostname : undefined,
        port,
        path: `${url.pathname}${url.search}`,
        method,
        headers: {
          host: url.host,
          "user-agent": options.userAgent ?? USER_AGENT,
          accept: "*/*",
          ...options.headers,
        },
        lookup: createPinnedLookup(pinned),
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const headers = headersFromNode(res.headers);
        if (method === "HEAD" || (status >= 300 && status < 400)) {
          destroyStream(res);
          resolve(new Response(null, { status, headers }));
          return;
        }
        const body = Readable.toWeb(res) as ReadableStream<Uint8Array>;
        resolve(new Response(body, { status, headers }));
      },
    );

    const abort = () => {
      req.destroy();
      reject(new NetworkError(`Request timed out for ${url.toString()}`));
    };
    const timer = setTimeout(abort, timeoutMs);
    req.on("timeout", abort);
    req.on("error", (error) => {
      clearTimeout(timer);
      reject(new NetworkError(`Request failed for ${url.toString()}: ${error.message}`));
    });
    req.on("close", () => clearTimeout(timer));
    req.end();
  });
}

/**
 * Reads at most `maxBytes` of the body. A longer body is cut at the cap and marked `truncated`, so the page may be
 * missing its end. Memory stays bounded either way.
 */
async function readBodyCapped(
  response: Response,
  maxBytes: number,
): Promise<{ body: string; bytes: number; truncated: boolean }> {
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    const sliced = buffer.byteLength > maxBytes ? buffer.subarray(0, maxBytes) : buffer;
    return { body: sliced.toString("utf8"), bytes: sliced.byteLength, truncated: buffer.byteLength > maxBytes };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const room = maxBytes - received;
      if (value.byteLength > room) {
        if (room > 0) chunks.push(value.subarray(0, room));
        received += Math.max(room, 0);
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      received += value.byteLength;
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof NetworkError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new NetworkError(`Failed to read response body: ${message}`);
  }

  const body = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
  return { body, bytes: received, truncated };
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Redirect bodies are discarded; cancellation failures are non-fatal.
  }
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function usesInjectedFetch(deps: HttpDeps): boolean {
  return deps.fetch !== defaultHttpDeps.fetch;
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
    const addresses = await resolveValidatedAddresses(current, deps);

    let response: Response;
    try {
      if (usesInjectedFetch(deps)) {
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
      } else {
        response = await pinnedRequest(current, addresses, {
          ...options,
          timeoutMs,
          method,
        });
      }
    } catch (error) {
      if (error instanceof SsrfError || error instanceof NetworkError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new NetworkError(`Request failed for ${current.toString()}: ${message}`);
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      await discardBody(response);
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
      await discardBody(response);
      return {
        url: current.toString(),
        status: response.status,
        headers: response.headers,
        body: "",
        bytes: 0,
        redirected,
        truncated: false,
      };
    }

    const { body, bytes, truncated } = await readBodyCapped(response, maxBytes);
    return {
      url: current.toString(),
      status: response.status,
      headers: response.headers,
      body,
      bytes,
      redirected,
      truncated,
    };
  }

  throw new NetworkError(`Exceeded maximum of ${MAX_REDIRECTS} redirects.`);
}
