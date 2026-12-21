import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit/run.js";
import { createFixtureDeps } from "./helpers.js";
import { healthySite } from "./fixtures/healthy-site.js";

describe("audit engine", () => {
  it("scores a healthy fixture and does not penalize training opt-out", async () => {
    const result = await runAudit("example.com", { includeWafCheck: true }, createFixtureDeps(healthySite));
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.crawlers).toHaveLength(16);
    expect(result.crawlers.slice(14).map((bot) => bot.token)).toEqual(["Googlebot", "Bingbot"]);
    expect(result.crawlers.find((bot) => bot.token === "OAI-SearchBot")?.status).toBe("allowed");
    expect(result.crawlers.find((bot) => bot.token === "GPTBot")?.status).toBe("blocked");
    expect(result.findings.some((item) => item.id === "training-GPTBot")).toBe(true);
    expect(result.findings.some((item) => item.severity === "P0 Blocking")).toBe(false);
    expect(result.subscores.aiCrawlers.score).toBe(30);
    expect(result.schema.sameAs.length).toBeGreaterThan(0);
    expect(result.waf.label).toMatch(/UA-based probe/);
  });

  it("emits P0 when citation search bots are blocked", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/robots.txt": {
          headers: { "content-type": "text/plain" },
          body: "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n",
        },
      },
    };
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(site));
    expect(result.findings.some((item) => item.id === "block-OAI-SearchBot" && item.severity === "P0 Blocking")).toBe(true);
    expect(result.p0Count).toBeGreaterThan(0);
  });

  it("flags homepage noindex as P0", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/": {
          headers: { "content-type": "text/html", "x-robots-tag": "noindex" },
          body: "<html><head><title>Hidden</title></head><body><p>Lots of words here to avoid the SPA detector. ".repeat(20) + "</p></body></html>",
        },
      },
    };
    const result = await runAudit("https://example.com", { includeWafCheck: false }, createFixtureDeps(site));
    expect(result.findings.some((item) => item.id === "noindex")).toBe(true);
  });

  it("rejects HTML served as llms.txt", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/llms.txt": {
          headers: { "content-type": "text/html" },
          body: "<!doctype html><html><body>app shell</body></html>",
        },
      },
    };
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(site));
    expect(result.llmsTxt.llms.soft404).toBe(true);
    expect(result.llmsTxt.llms.present).toBe(false);
  });

  it("skips WAF cleanly and rescales the score", async () => {
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(healthySite));
    expect(result.wafSkipped).toBe(true);
    expect(result.subscores.waf.skipped).toBe(true);
    expect(result.scaledFrom).toBe(85);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });

  it("does not penalize utility robots.txt disallows", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/robots.txt": {
          headers: { "content-type": "text/plain" },
          body: "User-agent: *\nAllow: /\nDisallow: /wp-admin/\nDisallow: /api/\nSitemap: https://example.com/sitemap.xml\n",
        },
      },
    };
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(site));
    expect(result.crawlers.every((bot) => bot.status === "allowed")).toBe(true);
    expect(result.subscores.aiCrawlers.score).toBe(30);
    expect(result.findings.some((item) => item.id.startsWith("partial-"))).toBe(false);
  });

  it("flags SPA shells as P0 and short SSR pages as non-P0", async () => {
    const spa = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/": {
          headers: { "content-type": "text/html" },
          body: '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>',
        },
      },
    };
    const thin = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/": {
          headers: { "content-type": "text/html" },
          body: "<!doctype html><html><head><title>Short Co</title><meta name=\"description\" content=\"Short page\"><link rel=\"canonical\" href=\"https://example.com/\"></head><body><h1>Short Co</h1><p>Hello world.</p></body></html>",
        },
      },
    };
    const spaResult = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(spa));
    const thinResult = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(thin));
    expect(spaResult.findings.some((item) => item.id === "ssr-shell" && item.severity === "P0 Blocking")).toBe(true);
    expect(spaResult.p0Count).toBeGreaterThan(0);
    expect(thinResult.findings.some((item) => item.id === "thin-html-content")).toBe(true);
    expect(thinResult.findings.some((item) => item.id === "ssr-shell")).toBe(false);
    expect(thinResult.p0Count).toBe(0);
  });

  it("resolves relative Sitemap directives against the site origin", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/robots.txt": {
          headers: { "content-type": "text/plain" },
          body: "User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n",
        },
      },
    };
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(site));
    expect(result.indexability.sitemapXml.ok).toBe(true);
    expect(result.indexability.sitemapXml.url).toBe("https://example.com/sitemap.xml");
  });

  it("flags bot-prefixed X-Robots-Tag noindex as P0", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/": {
          headers: { "content-type": "text/html", "x-robots-tag": "googlebot: noindex" },
          body: healthySite.routes["/"] && "body" in (healthySite.routes["/"] as object)
            ? (healthySite.routes["/"] as { body: string }).body
            : "",
        },
      },
    };
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(site));
    expect(result.findings.some((item) => item.id === "noindex" && item.severity === "P0 Blocking")).toBe(true);
  });

  it("detects WAF challenge signatures on AI user agents", async () => {
    const site = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/": ({ headers }: { headers: Headers }) => {
          const ua = headers.get("user-agent") ?? "";
          if (ua.includes("OAI-SearchBot")) {
            return {
              status: 403,
              headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
              body: "Just a moment...",
            };
          }
          return healthySite.routes["/"] as { headers: Record<string, string>; body: string };
        },
      },
    };
    const result = await runAudit("example.com", { includeWafCheck: true }, createFixtureDeps(site));
    expect(result.findings.some((item) => item.id === "waf-OAI-SearchBot")).toBe(true);
    expect(result.p0Count).toBeGreaterThan(0);
  });
});
