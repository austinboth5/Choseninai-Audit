import https from "node:https";
import { describe, expect, it, vi } from "vitest";
import { SsrfError, NetworkError } from "../src/errors.js";
import {
  createPinnedLookup,
  defaultHttpDeps,
  safeFetch,
} from "../src/net/fetch.js";
import { MAX_RESPONSE_BYTES } from "../src/version.js";
import { PUBLIC_IP, streamOfSize } from "./helpers.js";

describe("safeFetch SSRF and limits", () => {
  it("resolves DNS before requesting and blocks private answers", async () => {
    await expect(
      safeFetch("https://internal.example", {}, {
        lookup: async () => [{ address: "10.0.0.8", family: 4 }],
        fetch: async () => new Response("should not run"),
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("blocks IPv4-mapped IPv6 DNS answers", async () => {
    await expect(
      safeFetch("https://mapped.example", {}, {
        lookup: async () => [{ address: "::ffff:169.254.169.254", family: 6 }],
        fetch: async () => new Response("should not run"),
      }),
    ).rejects.toThrow(/169.254.169.254/);
  });

  it("blocks redirects onto private IPs", async () => {
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith("https://example.com")) {
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/secret" },
        });
      }
      return new Response("nope");
    };

    await expect(
      safeFetch("https://example.com/", {}, {
        lookup: async (hostname) => {
          if (hostname === "127.0.0.1") return [{ address: "127.0.0.1", family: 4 }];
          return [{ address: PUBLIC_IP, family: 4 }];
        },
        fetch: fetchMock,
      }),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("caps redirect hops at 5", async () => {
    let hops = 0;
    await expect(
      safeFetch("https://example.com/start", {}, {
        lookup: async () => [{ address: PUBLIC_IP, family: 4 }],
        fetch: async () => {
          hops += 1;
          return new Response(null, {
            status: 302,
            headers: { location: `https://example.com/r${hops}` },
          });
        },
      }),
    ).rejects.toThrow(/maximum of 5 redirects/);
  });

  it("cuts a streamed body at the 2 MB cap and marks it truncated", async () => {
    const res = await safeFetch("https://example.com/big", {}, {
      lookup: async () => [{ address: PUBLIC_IP, family: 4 }],
      fetch: async () =>
        new Response(streamOfSize(MAX_RESPONSE_BYTES + 1), {
          status: 200,
          headers: { "content-type": "text/plain" },
        }),
    });
    expect(res.bytes).toBe(MAX_RESPONSE_BYTES);
    expect(res.truncated).toBe(true);
    const small = await safeFetch("https://example.com/small", {}, {
      lookup: async () => [{ address: PUBLIC_IP, family: 4 }],
      fetch: async () => new Response("ok", { status: 200 }),
    });
    expect(small.truncated).toBe(false);
  });

  it("rejects a private DNS answer before the pinned connection is opened", async () => {
    const requestSpy = vi.spyOn(https, "request");
    await expect(
      safeFetch("https://rebind.example/", {}, {
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        fetch: defaultHttpDeps.fetch,
      }),
    ).rejects.toBeInstanceOf(SsrfError);
    expect(requestSpy).not.toHaveBeenCalled();
    requestSpy.mockRestore();
  });

  it("pins lookup to the validated IP and ignores a later rebound answer", async () => {
    const pinned = createPinnedLookup({ address: PUBLIC_IP, family: 4 });
    await new Promise<void>((resolve, reject) => {
      pinned("rebind.example", {}, (error, address, family) => {
        try {
          expect(error).toBeNull();
          expect(address).toBe(PUBLIC_IP);
          expect(family).toBe(4);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });

    let lookups = 0;
    const requestSpy = vi.spyOn(https, "request").mockImplementation(((
      options: https.RequestOptions,
    ) => {
      options.lookup?.("rebind.example", {}, (error, address) => {
        expect(error).toBeNull();
        expect(address).toBe(PUBLIC_IP);
      });
      expect(options.servername).toBe("rebind.example");
      expect((options.headers as Record<string, string> | undefined)?.host).toBe("rebind.example");
      throw new Error("stop-before-network");
    }) as unknown as typeof https.request);

    await expect(
      safeFetch("https://rebind.example/", {}, {
        lookup: async () => {
          lookups += 1;
          if (lookups === 1) return [{ address: PUBLIC_IP, family: 4 }];
          return [{ address: "127.0.0.1", family: 4 }];
        },
        fetch: defaultHttpDeps.fetch,
      }),
    ).rejects.toThrow(/stop-before-network|Request failed/);
    expect(lookups).toBe(1);
    expect(requestSpy).toHaveBeenCalledTimes(1);
    requestSpy.mockRestore();
  });

  it("returns a public response under the size cap", async () => {
    const result = await safeFetch("https://example.com/", {}, {
      lookup: async () => [{ address: PUBLIC_IP, family: 4 }],
      fetch: async () => new Response("hello", { status: 200 }),
    });
    expect(result.body).toBe("hello");
    expect(result.status).toBe(200);
  });
});
