import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit/run.js";
import { createFixtureDeps } from "./helpers.js";
import { healthySite } from "./fixtures/healthy-site.js";

describe("audit engine", () => {
  it("scores a healthy fixture and does not penalize training opt-out", async () => {
    const result = await runAudit("example.com", { includeWafCheck: true }, createFixtureDeps(healthySite));
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.crawlers).toHaveLength(14);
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
