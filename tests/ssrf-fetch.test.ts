import { describe, expect, it } from "vitest";
import { SsrfError, NetworkError } from "../src/errors.js";
import { safeFetch } from "../src/net/fetch.js";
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

  it("enforces the 2 MB streaming body cap", async () => {
    await expect(
      safeFetch("https://example.com/big", {}, {
        lookup: async () => [{ address: PUBLIC_IP, family: 4 }],
        fetch: async () =>
          new Response(streamOfSize(MAX_RESPONSE_BYTES + 1), {
            status: 200,
            headers: { "content-type": "text/plain" },
          }),
      }),
    ).rejects.toBeInstanceOf(NetworkError);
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
