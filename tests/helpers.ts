import type { HttpDeps } from "../src/net/fetch.js";

export const PUBLIC_IP = "93.184.216.34";

export type FixtureRoute = {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  location?: string;
};

export type FixtureSite = {
  host?: string;
  routes: Record<string, FixtureRoute | ((request: { url: URL; headers: Headers }) => FixtureRoute)>;
  lookup?: HttpDeps["lookup"];
};

function jsonResponse(route: FixtureRoute): Response {
  const headers = new Headers(route.headers ?? {});
  if (route.location) headers.set("location", route.location);
  if (route.status && route.status >= 300 && route.status < 400) {
    return new Response(null, { status: route.status, headers });
  }
  return new Response(route.body ?? "", {
    status: route.status ?? 200,
    headers,
  });
}

export function createFixtureDeps(site: FixtureSite): HttpDeps {
  const host = site.host ?? "example.com";
  return {
    lookup:
      site.lookup ??
      (async (hostname) => {
        if (hostname === host || hostname.endsWith(`.${host}`) || hostname === "cdn.example.com") {
          return [{ address: PUBLIC_IP, family: 4 }];
        }
        if (hostname === "127.0.0.1" || hostname === "localhost") {
          return [{ address: "127.0.0.1", family: 4 }];
        }
        return [{ address: PUBLIC_IP, family: 4 }];
      }),
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      const key = url.pathname;
      const route = site.routes[key] ?? site.routes[url.toString()];
      if (!route) {
        return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
      }
      const resolved = typeof route === "function" ? route({ url, headers }) : route;
      return jsonResponse(resolved);
    },
  };
}

export function streamOfSize(bytes: number): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      const chunk = new Uint8Array(64 * 1024);
      let sent = 0;
      while (sent < bytes) {
        const size = Math.min(chunk.byteLength, bytes - sent);
        controller.enqueue(chunk.subarray(0, size));
        sent += size;
      }
      controller.close();
    },
  });
}

/** Fixture deps that also record every URL fetched, for tests that must prove zero (or an exact count of) requests. */
export function recordingDeps(site: FixtureSite): HttpDeps & { fetches: string[] } {
  const base = createFixtureDeps(site);
  const fetches: string[] = [];
  return {
    fetches,
    lookup: base.lookup,
    fetch: async (input, init) => {
      fetches.push(new URL(String(input)).toString());
      return base.fetch(input, init);
    },
  };
}
