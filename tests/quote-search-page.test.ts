import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { inspectRobotsTxt, runAudit } from "../src/audit/run.js";
import { AI_BOTS, ALL_BOTS, SEARCH_INDEX_BOTS, WAF_PROBE_BOTS } from "../src/audit/bots.js";
import type { AuditResult } from "../src/audit/types.js";
import { AuditError, SsrfError } from "../src/errors.js";
import { createMcpServer, handleAuditDomain } from "../src/mcp.js";
import { MAX_PAGE_INPUT, normalizeTarget, resolvePageUrl } from "../src/net/url.js";
import { nosnippetBlocks, readPageDirectives, readRobotsDirectives } from "../src/parse/directives.js";
import { evaluatePath, parseRobotsTxt, robotsPatternMatches } from "../src/parse/robots.js";
import { MAX_RESPONSE_BYTES } from "../src/version.js";
import { HEALTHY_HTML, healthySite } from "./fixtures/healthy-site.js";
import { recordingDeps, type FixtureRoute, type FixtureSite } from "./helpers.js";

/** Google's "don't quote me" tags, Googlebot and Bingbot access, and auditing one page. */

const TRACKED = ALL_BOTS.map((bot) => bot.token);
const meta = (name: string, content: string) => ({ name, content });
const read = (input: Parameters<typeof readRobotsDirectives>[0]) => readRobotsDirectives({ trackedBots: TRACKED, ...input });

const html = (head: string, body = HEALTHY_BODY) => `<!doctype html><html><head><title>Northstar</title>${head}</head><body>${body}</body></html>`;
const HEALTHY_BODY = HEALTHY_HTML.slice(HEALTHY_HTML.indexOf("<body>") + 6, HEALTHY_HTML.indexOf("</body>"));
const withHead = (extra: string) => HEALTHY_HTML.replace("</head>", `${extra}</head>`);
const htmlRoute = (body: string, headers: Record<string, string> = {}) => ({
  headers: { "content-type": "text/html; charset=utf-8", ...headers },
  body,
});

type Route = FixtureRoute;

function fixtureDeps(options: { routes?: Record<string, Route>; lookup?: FixtureSite["lookup"] } = {}) {
  return recordingDeps({
    host: "example.com",
    routes: { ...healthySite.routes, ...options.routes },
    lookup: options.lookup,
  });
}

/** The WAF probe is off here so request counts and scores line up with the hosted MCP, where it is opt-in. */
async function audit(routes: Record<string, Route>, page?: string) {
  const deps = fixtureDeps({ routes });
  const result = await runAudit("example.com", { page, includeWafCheck: false }, deps);
  return { result, deps };
}

const ids = (result: AuditResult) => result.findings.map((item) => item.id);

describe("readRobotsDirectives", () => {
  it("reads noindex and none as whole directives only", () => {
    expect(read({ metas: [meta("robots", "index, follow, max-image-preview:none")] })).toEqual({ noindex: false, noSnippet: false });
    expect(read({ metas: [meta("robots", "max-video-preview:0")] })).toEqual({ noindex: false, noSnippet: false });
    expect(read({ metas: [meta("robots", "none")] }).noindex).toBe(true);
    expect(read({ metas: [meta("ROBOTS", "NOINDEX, NOFOLLOW")] }).noindex).toBe(true);
    expect(read({ metas: [meta("robots", "noindex nofollow")] }).noindex).toBe(true);
    expect(read({ metas: [meta("robots", "noindexer, nonesuch")] }).noindex).toBe(false);
  });

  it("keeps space-separated directives before a value directive", () => {
    expect(read({ metas: [meta("robots", "noindex max-snippet:0")] })).toEqual({ noindex: true, noSnippet: true });
    expect(read({ headers: ["noindex max-snippet:0"] })).toEqual({ noindex: true, noSnippet: true });
    expect(read({ metas: [meta("robots", "follow max-image-preview:none")] })).toEqual({ noindex: false, noSnippet: false });
  });

  it("reads nosnippet and max-snippet:0, but not -1 or a positive length", () => {
    expect(read({ metas: [meta("robots", "nosnippet")] }).noSnippet).toBe(true);
    expect(read({ metas: [meta("robots", "max-snippet:0")] }).noSnippet).toBe(true);
    expect(read({ metas: [meta("robots", "max-snippet: 0")] }).noSnippet).toBe(true);
    expect(read({ metas: [meta("robots", "max-snippet:-1")] }).noSnippet).toBe(false);
    expect(read({ metas: [meta("robots", "max-snippet:20")] }).noSnippet).toBe(false);
    expect(read({ metas: [meta("robots", "max-snippet:none")] }).noSnippet).toBe(false);
  });

  it("honors scope: googlebot counts, a tracked bot counts for noindex only, other bots are ignored", () => {
    expect(read({ metas: [meta("googlebot", "noindex")] }).noindex).toBe(true);
    expect(read({ metas: [meta("googlebot", "nosnippet")] }).noSnippet).toBe(true);
    expect(read({ metas: [meta("GPTBot", "noindex")] }).noindex).toBe(true);
    expect(read({ metas: [meta("gptbot", "nosnippet")] }).noSnippet).toBe(false);
    expect(read({ metas: [meta("otherbot", "noindex, nosnippet")] })).toEqual({ noindex: false, noSnippet: false });
    expect(read({ metas: [meta("description", "noindex")] }).noindex).toBe(false);
    expect(read({ metas: [meta("googlebot-news", "nosnippet")] }).noSnippet).toBe(false);
  });

  it("counts a bingbot noindex only when Bingbot is tracked", () => {
    expect(read({ metas: [meta("bingbot", "noindex, nosnippet")] })).toEqual({ noindex: true, noSnippet: false });
    expect(readRobotsDirectives({ metas: [meta("bingbot", "noindex")], trackedBots: AI_BOTS.map((bot) => bot.token) }).noindex).toBe(false);
  });

  it("reads scoped X-Robots-Tag headers, a scope holding until the next one", () => {
    expect(read({ headers: ["noindex"] }).noindex).toBe(true);
    expect(read({ headers: ["googlebot: noindex"] }).noindex).toBe(true);
    expect(read({ headers: ["otherbot: noindex, nosnippet"] })).toEqual({ noindex: false, noSnippet: false });
    expect(read({ headers: ["googlebot: nofollow, otherbot: noindex, nofollow"] }).noindex).toBe(false);
    expect(read({ headers: ["otherbot: noindex, googlebot: nosnippet"] })).toEqual({ noindex: false, noSnippet: true });
    expect(read({ headers: ["googlebot: max-snippet:0"] }).noSnippet).toBe(true);
    expect(read({ headers: ["PerplexityBot: noindex"] }).noindex).toBe(true);
    expect(read({ headers: ["PerplexityBot: nosnippet"] }).noSnippet).toBe(false);
    expect(read({ headers: ["max-image-preview:none"] }).noindex).toBe(false);
    expect(read({ headers: [null, undefined, ""] })).toEqual({ noindex: false, noSnippet: false });
  });

  it("does not take an unavailable_after date for a user agent", () => {
    expect(read({ headers: ["unavailable_after: Sunday, 01-Jul-2026 15:00:00 PST, noindex"] }).noindex).toBe(true);
  });

  it("stays fast on a hostile header", () => {
    const started = Date.now();
    read({ headers: [`${"a:".repeat(200_000)}noindex`, `${", ".repeat(200_000)}`] });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("nosnippetBlocks", () => {
  it("takes span, div, and section elements marked data-nosnippet, counting nesting", () => {
    expect(nosnippetBlocks("<p>a</p><div data-nosnippet><div>x</div>y</div><p>b</p>")).toEqual(["<div>x</div>y"]);
    expect(nosnippetBlocks('<span data-nosnippet="">s</span><section class="x" data-nosnippet>t</section>')).toEqual(["s", "t"]);
    expect(nosnippetBlocks("<p data-nosnippet>p is not honored</p>")).toEqual([]);
    expect(nosnippetBlocks("<p>the word data-nosnippet in text</p>")).toEqual([]);
    expect(nosnippetBlocks("<div data-nosnippet-x>no</div><div aria-data-nosnippet>no</div>")).toEqual([]);
  });

  it("ignores the word inside another attribute's quoted value", () => {
    expect(nosnippetBlocks('<div class="card data-nosnippet big">no</div>')).toEqual([]);
    expect(nosnippetBlocks("<div title='x data-nosnippet'>no</div><span data-nosnippet>yes</span>")).toEqual(["yes"]);
  });

  it("takes the outer one only, and stops at one that never closes", () => {
    expect(nosnippetBlocks("<div data-nosnippet>a<span data-nosnippet>b</span></div>")).toEqual(["a<span data-nosnippet>b</span>"]);
    expect(nosnippetBlocks("<div data-nosnippet>a<div data-nosnippet>b")).toEqual([]);
  });

  it("stays linear on a page of unclosed or repeated markers", () => {
    const started = Date.now();
    nosnippetBlocks(`<div>${"<div data-nosnippet>".repeat(50_000)}`);
    nosnippetBlocks(`<x ${"data-nosnippet ".repeat(60_000)}`);
    nosnippetBlocks(`<div class="${"data-nosnippet ".repeat(60_000)}">`);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("walks a long start tag once, not once per marker inside it", () => {
    // Many markers per tag, each tag just under the look-back cap, for about 1 MB.
    const tag = `<x ${"data-nosnippet ".repeat(135)}`;
    const hostile = tag.repeat(Math.floor(1_000_000 / tag.length));
    const started = Date.now();
    expect(nosnippetBlocks(hostile)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(300);
    // The carried quote state still sees a quote opened earlier in the same tag.
    expect(nosnippetBlocks(`<div title="a data-nosnippet b data-nosnippet">no</div><div data-nosnippet>yes</div>`)).toEqual(["yes"]);
    expect(nosnippetBlocks(`<div title="a" data-nosnippet>yes</div>`)).toEqual(["yes"]);
  });
});

describe("readPageDirectives", () => {
  const page = (body: string, head = "") => `<html><head>${head}</head><body>${body}</body></html>`;
  const most = "<main><h1>Acme</h1><div data-nosnippet><p>Almost all of the words on this page sit in here.</p></div></main>";
  const little =
    "<main><h1>Acme pricing and plans for teams</h1><p>Most of the words on this page can be quoted.</p><span data-nosnippet>x</span></main>";
  const outside =
    "<main><h1>Acme</h1><p>Main text that anyone may quote here.</p></main><footer><div data-nosnippet>Footer words, many many many many many many many</div></footer>";
  const readPage = (body: string, opts: { head?: string; header?: string | null; truncated?: boolean } = {}) =>
    readPageDirectives({ html: page(body, opts.head), xRobotsTag: opts.header ?? null, truncated: opts.truncated ?? false, trackedBots: TRACKED });

  it("counts data-nosnippet when it holds at least half the main text", () => {
    expect(readPage(most)).toMatchObject({ noSnippet: true, noSnippetSources: ["data-nosnippet"] });
    expect(readPage(most).nosnippetShare).toBeGreaterThanOrEqual(0.5);
    expect(readPage(little).noSnippet).toBe(false);
    expect(readPage(outside).noSnippet).toBe(false);
  });

  it("does not claim data-nosnippet on a page cut at the size cap, but still reads head tags", () => {
    expect(readPage(most, { truncated: true })).toMatchObject({ noSnippet: false, nosnippetShare: null });
    expect(readPage(most, { truncated: true, head: '<meta name="robots" content="nosnippet">' })).toMatchObject({
      noSnippet: true,
      noSnippetSources: ["meta robots"],
    });
  });

  it("names each source in a fixed order", () => {
    const all = readPage(most, {
      head: '<meta name="robots" content="nosnippet"><meta name="googlebot" content="max-snippet:0">',
      header: "googlebot: nosnippet",
    });
    expect(all.noSnippetSources).toEqual(["meta robots", "meta googlebot", "X-Robots-Tag", "data-nosnippet"]);
  });

  it("reads a meta tag's name as a whole attribute, not data-name", () => {
    expect(readPage("<main><p>Text</p></main>", { head: '<meta data-name="robots" name="viewport" content="noindex">' }).noindex).toBe(false);
  });
});

describe("audit_domain: Google's don't-quote tags", () => {
  it("adds no finding on a healthy page and scores it 100", async () => {
    const { result } = await audit({});
    expect(ids(result)).not.toContain("nosnippet");
    expect(result.indexability).toMatchObject({ noindex: false, noSnippet: false, noSnippetSources: [] });
    expect(result.subscores.indexability.score).toBe(20);
    expect(result.subscores.aiCrawlers.score).toBe(30);
  });

  it("flags nosnippet as P1 High, names Google, and costs 2 points (less than noindex)", async () => {
    const { result } = await audit({ "/": htmlRoute(withHead('<meta name="googlebot" content="nosnippet">')) });
    const item = result.findings.find((entry) => entry.id === "nosnippet")!;
    expect(item.severity).toBe("P1 High");
    expect(item.title).toBe("Homepage tells Google not to quote it");
    expect(item.explanation).toContain("Google");
    expect(item.explanation).toContain("meta googlebot");
    expect(item.explanation).toContain("AI Overviews");
    for (const text of [item.title, item.explanation, item.fix]) expect(text).not.toMatch(/—/);
    expect(result.subscores.indexability.score).toBe(18);
    const noindex = await audit({ "/": htmlRoute(withHead('<meta name="robots" content="noindex">')) });
    expect(noindex.result.subscores.indexability.score).toBeLessThan(18);
  });

  it("reads max-snippet:0 from a googlebot-scoped X-Robots-Tag header", async () => {
    const { result } = await audit({ "/": htmlRoute(HEALTHY_HTML, { "x-robots-tag": "googlebot: max-snippet:0" }) });
    expect(result.findings.find((entry) => entry.id === "nosnippet")?.explanation).toContain("X-Robots-Tag");
    expect(result.indexability.noSnippetSources).toEqual(["X-Robots-Tag"]);
  });

  it("ignores max-snippet:-1, an AI bot's nosnippet, and another bot's scope", async () => {
    for (const route of [
      htmlRoute(withHead('<meta name="robots" content="max-snippet:-1">')),
      htmlRoute(withHead('<meta name="GPTBot" content="nosnippet">')),
      htmlRoute(HEALTHY_HTML, { "x-robots-tag": "otherbot: noindex, nosnippet" }),
    ]) {
      const { result } = await audit({ "/": route });
      expect(ids(result)).not.toContain("nosnippet");
      expect(ids(result)).not.toContain("noindex");
    }
  });

  it("reports only the noindex on a page that is also nosnippet", async () => {
    const { result } = await audit({ "/": htmlRoute(withHead('<meta name="robots" content="noindex max-snippet:0">')) });
    expect(ids(result)).toContain("noindex");
    expect(ids(result)).not.toContain("nosnippet");
    expect(result.indexability).toMatchObject({ noindex: true, noSnippet: false, noSnippetSources: [] });
  });

  it("no longer reads max-image-preview:none or a word that starts with noindex as noindex", async () => {
    for (const content of ["index, follow, max-image-preview:none", "noindexer"]) {
      const { result } = await audit({ "/": htmlRoute(withHead(`<meta name="robots" content="${content}">`)) });
      expect(ids(result)).not.toContain("noindex");
    }
    const none = await audit({ "/": htmlRoute(withHead('<meta name="robots" content="none">')) });
    expect(ids(none.result)).toContain("noindex");
    const google = await audit({ "/": htmlRoute(withHead('<meta name="googlebot" content="noindex">')) });
    expect(ids(google.result)).toContain("noindex");
  });

  it("counts data-nosnippet over most of the main text, but not on a page cut at the size cap", async () => {
    const marked = html("", `<main><h1>Northstar</h1><div data-nosnippet>${HEALTHY_BODY}</div></main>`);
    const { result } = await audit({ "/": htmlRoute(marked) });
    expect(result.indexability.noSnippetSources).toEqual(["data-nosnippet"]);
    const explanation = result.findings.find((entry) => entry.id === "nosnippet")?.explanation ?? "";
    expect(explanation).toMatch(/data-nosnippet covers \d+% of the main text/);
    expect(explanation).toContain("Google does not show text inside data-nosnippet parts");
    expect(explanation).not.toContain("marked nosnippet or max-snippet:0");

    const huge = html("", `<main><h1>Northstar</h1><div data-nosnippet>${HEALTHY_BODY}</div></main>${"<p>filler</p>".repeat(MAX_RESPONSE_BYTES / 10)}`);
    const cut = await audit({ "/": htmlRoute(huge) });
    expect(cut.result.page.truncated).toBe(true);
    expect(cut.result.indexability.nosnippetShare).toBeNull();
    expect(ids(cut.result)).not.toContain("nosnippet");
  });
});

describe("Googlebot and Bingbot", () => {
  it("adds 2 search bots to the 14 AI crawlers with their published tokens", () => {
    expect(AI_BOTS).toHaveLength(14);
    expect(SEARCH_INDEX_BOTS.map((bot) => bot.token)).toEqual(["Googlebot", "Bingbot"]);
    expect(SEARCH_INDEX_BOTS.every((bot) => bot.category === "index")).toBe(true);
    expect(ALL_BOTS).toHaveLength(16);
  });

  it("lists both in audit_domain and check_robots_txt", async () => {
    const { result } = await audit({});
    expect(result.crawlers).toHaveLength(16);
    expect(result.crawlers.filter((crawler) => crawler.category === "index").map((crawler) => crawler.token)).toEqual(["Googlebot", "Bingbot"]);
    const robots = await inspectRobotsTxt("example.com", {}, fixtureDeps());
    expect(robots.crawlers.map((crawler) => crawler.token)).toEqual(expect.arrayContaining(["Googlebot", "Bingbot"]));
  });

  it("makes a Googlebot or Bingbot block a P0 finding that says why", async () => {
    const robots = "User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /\n\nUser-agent: bingbot\nDisallow: /\n\nSitemap: https://example.com/sitemap.xml\n";
    const { result } = await audit({ "/robots.txt": { headers: { "content-type": "text/plain" }, body: robots } });
    const google = result.findings.find((entry) => entry.id === "block-Googlebot")!;
    const bing = result.findings.find((entry) => entry.id === "block-Bingbot")!;
    expect(google.severity).toBe("P0 Blocking");
    expect(bing.severity).toBe("P0 Blocking");
    expect(google.explanation).toContain("AI Overviews");
    expect(google.explanation).toContain("not an AI crawler");
    expect(bing.explanation).toContain("Bing");
    expect(google.fix).toBe("User-agent: Googlebot\nAllow: /");
    for (const text of [google.title, google.explanation, bing.explanation]) expect(text).not.toMatch(/—/);
    expect(result.subscores.aiCrawlers.score).toBe(22);
    expect(result.p0Count).toBe(2);
  });

  it("does not add either to the WAF probe", () => {
    expect(WAF_PROBE_BOTS).not.toContain("Googlebot" as never);
    expect(WAF_PROBE_BOTS).not.toContain("Bingbot" as never);
  });
});

describe("audit_domain page input", () => {
  const pricing = HEALTHY_HTML.replace(
    /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Northstar"}</script>',
  );

  it("audits the page for page checks and the site for robots.txt, llms.txt, and sitemap", async () => {
    const { result, deps } = await audit({ "/pricing": htmlRoute(pricing) }, "/pricing");
    const paths = deps.fetches.map((url) => new URL(url).pathname).sort();
    expect(paths).toEqual(["/llms-full.txt", "/llms.txt", "/pricing", "/robots.txt", "/sitemap.xml"]);
    expect(result.mode).toBe("page");
    expect(result.url).toBe("https://example.com");
    expect(result.page).toMatchObject({ requested: "https://example.com/pricing", path: "/pricing", status: 200 });
  });

  it("skips homepage-only entity, WebSite, and sameAs checks and scales the total", async () => {
    const { result } = await audit({ "/pricing": htmlRoute(pricing) }, "/pricing");
    for (const id of ["entity-schema-missing", "website-schema-missing", "sameas-missing"]) expect(ids(result)).not.toContain(id);
    expect(result.schema.entityChecksSkipped).toBe(true);
    expect(result.subscores.schema.max).toBe(6);
    expect(result.scaledFrom).toBe(71);
    expect(result.score).toBe(100);
  });

  it("says a page without JSON-LD is polish, not a missing brand entity", async () => {
    const bare = HEALTHY_HTML.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, "");
    const { result } = await audit({ "/pricing": htmlRoute(bare) }, "/pricing");
    const item = result.findings.find((entry) => entry.id === "jsonld-missing")!;
    expect(item.severity).toBe("P2 Polish");
    expect(item.title).toBe("No JSON-LD found on this page");
  });

  it("reads robots.txt rules for the page's path", async () => {
    const robots = "User-agent: *\nDisallow: /pricing\n\nSitemap: https://example.com/sitemap.xml\n";
    const routes = { "/robots.txt": { headers: { "content-type": "text/plain" }, body: robots }, "/pricing": htmlRoute(pricing) };
    const page = await audit(routes, "/pricing");
    const google = page.result.crawlers.find((crawler) => crawler.token === "Googlebot")!;
    expect(google).toMatchObject({ status: "blocked", matchedRule: "Disallow: /pricing" });
    expect(page.result.findings.find((entry) => entry.id === "block-Googlebot")?.title).toBe("Googlebot is blocked in robots.txt for this page");
    expect(page.result.findings.find((entry) => entry.id === "block-OAI-SearchBot")?.severity).toBe("P0 Blocking");
    const site = await audit(routes);
    expect(site.result.crawlers.find((crawler) => crawler.token === "Googlebot")?.status).toBe("partial");
  });

  it("reads quoting and noindex from the page, not the homepage", async () => {
    const { result } = await audit(
      { "/pricing": htmlRoute(pricing.replace("</head>", '<meta name="robots" content="nosnippet"></head>')) },
      "/pricing",
    );
    expect(result.findings.find((entry) => entry.id === "nosnippet")?.title).toBe("This page tells Google not to quote it");
  });

  it("accepts a full URL on the same host, keeps the query, and drops the fragment", async () => {
    const { result } = await audit({ "/pricing": htmlRoute(pricing) }, "https://example.com/pricing?plan=team#faq");
    expect(result.page.requested).toBe("https://example.com/pricing?plan=team");
    expect(result.page.path).toBe("/pricing?plan=team");
  });

  it("treats a page that is the homepage as a normal site audit", async () => {
    const { result } = await audit({}, "/");
    expect(result.mode).toBe("site");
    expect(result.scaledFrom).toBe(85);
  });

  it("refuses a page that returns 404", async () => {
    await expect(audit({}, "/missing")).rejects.toBeInstanceOf(AuditError);
  });

  it("refuses a page that returns 410, naming the status", async () => {
    await expect(audit({ "/gone": { status: 410, body: "gone" } }, "/gone")).rejects.toThrow(/HTTP 410/);
  });

  it("keeps the site's own port for a path, and refuses a different port", async () => {
    const site = normalizeTarget("https://example.com:8443");
    expect(resolvePageUrl(site, "/pricing").toString()).toBe("https://example.com:8443/pricing");
    expect(resolvePageUrl(site, "https://EXAMPLE.com:8443/pricing").toString()).toBe("https://example.com:8443/pricing");
    expect(() => resolvePageUrl(site, "https://example.com/pricing")).toThrow(SsrfError);
  });

  it("runs the optional WAF probe against the page", async () => {
    const deps = fixtureDeps({ routes: { "/pricing": htmlRoute(pricing) } });
    const result = await runAudit("example.com", { page: "/pricing", includeWafCheck: true }, deps);
    expect(deps.fetches.filter((url) => url.endsWith("/pricing"))).toHaveLength(1 + WAF_PROBE_BOTS.length);
    expect(deps.fetches.some((url) => new URL(url).pathname === "/")).toBe(false);
    expect(result.scaledFrom).toBe(86);
  });

  it.each([
    ["a private address", "http://127.0.0.1/x"],
    ["a metadata address", "http://169.254.169.254/latest/meta-data"],
    ["a different host", "https://other.example/pricing"],
    ["a subdomain of the site", "https://www.example.com/pricing"],
    ["a protocol-relative URL", "//other.example/pricing"],
    ["a different scheme on the same host", "http://example.com/pricing"],
    ["a non-http scheme", "ftp://example.com/pricing"],
    ["a javascript URL", "javascript:alert(1)"],
    ["a file URL", "file:///etc/passwd"],
    ["credentials in the URL", "https://user:pass@example.com/pricing"],
    ["an odd port", "https://example.com:8443/pricing"],
    ["a bare word", "pricing"],
    ["a backslash", "/\\other.example/x"],
    ["a tab that would make a protocol-relative URL", "/\t/other.example/x"],
    ["an empty page", "   "],
    ["an over-long path", `/${"a".repeat(MAX_PAGE_INPUT)}`],
  ])("refuses %s before any fetch", async (_label, page) => {
    const deps = fixtureDeps();
    await expect(runAudit("example.com", { page, includeWafCheck: false }, deps)).rejects.toBeInstanceOf(SsrfError);
    expect(deps.fetches).toEqual([]);
    expect(() => resolvePageUrl(normalizeTarget("example.com"), page)).toThrow(SsrfError);
  });

  it("still re-checks a page's redirect onto a private address", async () => {
    const deps = fixtureDeps({ routes: { "/go": { status: 302, location: "http://10.0.0.8/secret" } } });
    await expect(runAudit("example.com", { page: "/go", includeWafCheck: false }, deps)).rejects.toBeInstanceOf(SsrfError);
    expect(deps.fetches.some((url) => url.includes("10.0.0.8"))).toBe(false);
  });

  it("refuses a page whose host resolves to a private address", async () => {
    const deps = fixtureDeps({ lookup: async () => [{ address: "10.0.0.8", family: 4 }] });
    await expect(runAudit("example.com", { page: "/pricing", includeWafCheck: false }, deps)).rejects.toBeInstanceOf(SsrfError);
  });

});

describe("robots.txt rules against a page path", () => {
  it("matches * and a final $ the way RFC 9309 does", () => {
    expect(robotsPatternMatches("/pricing", "/pricing/team")).toBe(true);
    expect(robotsPatternMatches("/pricing$", "/pricing")).toBe(true);
    expect(robotsPatternMatches("/pricing$", "/pricing/team")).toBe(false);
    expect(robotsPatternMatches("/*.pdf$", "/files/a.pdf")).toBe(true);
    expect(robotsPatternMatches("/*.pdf$", "/files/a.pdf?x=1")).toBe(false);
    expect(robotsPatternMatches("/*.pdf", "/files/a.pdf?x=1")).toBe(true);
    expect(robotsPatternMatches("/a*b*c", "/axxbyyc")).toBe(true);
    expect(robotsPatternMatches("/a*b*c", "/axxcyyb")).toBe(false);
    expect(robotsPatternMatches("/a*b$", "/ab")).toBe(true);
    expect(robotsPatternMatches("/a*ab$", "/ab")).toBe(false);
    expect(robotsPatternMatches("/*?plan=", "/pricing?plan=team")).toBe(true);
    expect(robotsPatternMatches("/a$b", "/a$b")).toBe(true);
    expect(robotsPatternMatches("*", "/anything")).toBe(true);
    expect(robotsPatternMatches("$", "/")).toBe(false);
    expect(robotsPatternMatches("/a.c", "/abc")).toBe(false);
  });

  it("stays fast when the site's pattern and the caller's page are both hostile", () => {
    const parsed = parseRobotsTxt(`User-agent: *\nDisallow: /${"*a".repeat(40)}*b\n`);
    const started = Date.now();
    expect(evaluatePath(parsed, "Googlebot", `/${"a".repeat(2_000)}`).allowed).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("finishes a page audit against a backtracking robots.txt pattern", async () => {
    const robots = `User-agent: *\nDisallow: /${"*a".repeat(30)}*b\n\nSitemap: https://example.com/sitemap.xml\n`;
    const path = `/${"a".repeat(1_500)}`;
    const started = Date.now();
    const { result } = await audit(
      { "/robots.txt": { headers: { "content-type": "text/plain" }, body: robots }, [path]: htmlRoute(HEALTHY_HTML) },
      path,
    );
    expect(result.crawlers.every((crawler) => crawler.status === "allowed")).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("audit_domain page input over MCP", () => {
  async function listTools() {
    const server = createMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    return { client, close: () => Promise.all([client.close(), server.close()]) };
  }

  it("lists the optional page input on audit_domain and keeps three tools", async () => {
    const { client, close } = await listTools();
    const { tools } = await client.listTools();
    await close();
    expect(tools).toHaveLength(3);
    const auditTool = tools.find((tool) => tool.name === "audit_domain")!;
    const props = auditTool.inputSchema.properties as Record<string, { maxLength?: number }>;
    expect(props.page).toBeTruthy();
    expect(props.page?.maxLength).toBe(MAX_PAGE_INPUT);
    expect(auditTool.inputSchema.required ?? []).not.toContain("page");
    expect(auditTool.description).toContain("14 AI crawlers plus Googlebot and Bingbot");
    const robots = tools.find((tool) => tool.name === "check_robots_txt")!;
    expect(robots.description).toContain("Googlebot, Bingbot");
  });

  it("rejects an over-long page at the input schema", async () => {
    const { client, close } = await listTools();
    const result = (await client.callTool({
      name: "audit_domain",
      arguments: { domain: "example.com", page: `/${"a".repeat(MAX_PAGE_INPUT + 10)}` },
    })) as { isError?: boolean; content?: { text?: string }[] };
    await close();
    expect(result.isError).toBe(true);
    expect(result.content?.[0]?.text).toMatch(/Too big|too_big|at most/i);
  });

  it("returns page mode from the handler", async () => {
    const deps = fixtureDeps({ routes: { "/pricing": htmlRoute(HEALTHY_HTML) } });
    const page = await handleAuditDomain({ domain: "example.com", page: "/pricing", includeWafCheck: false }, deps);
    expect(page.content[0]?.text).toContain('"mode": "page"');
    const home = await handleAuditDomain({ domain: "example.com", includeWafCheck: false }, deps);
    expect(home.content[0]?.text).toContain('"mode": "site"');
  });

  it("returns a tool error for a page on another host, with no fetch", async () => {
    const deps = fixtureDeps();
    const result = await handleAuditDomain({ domain: "example.com", page: "https://other.example/x" }, deps);
    expect("isError" in result && result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/same site/);
    expect(deps.fetches).toEqual([]);
  });

  it("makes 5 requests to the audited site per page or site audit without the WAF probe", async () => {
    for (const page of [undefined, "/pricing"]) {
      const deps = fixtureDeps({ routes: { "/pricing": htmlRoute(HEALTHY_HTML) } });
      await runAudit("example.com", { page, includeWafCheck: false }, deps);
      expect(deps.fetches.filter((url) => new URL(url).hostname === "example.com")).toHaveLength(5);
    }
  });
});
