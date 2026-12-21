import { describe, expect, it } from "vitest";
import { directiveWords, flattenJsonLd, parseHtml } from "../src/parse/html.js";
import { readRobotsDirectives } from "../src/parse/directives.js";
import { looksLikeHtml } from "../src/parse/llms.js";
import { HEALTHY_HTML } from "./fixtures/healthy-site.js";

describe("HTML / JSON-LD extraction", () => {
  it("extracts title, description, canonical, and JSON-LD graph nodes", () => {
    const parsed = parseHtml(HEALTHY_HTML);
    expect(parsed.title).toMatch(/Northstar Analytics/);
    expect(parsed.description).toMatch(/B2B SaaS/);
    expect(parsed.canonical).toBe("https://example.com/");
    expect(parsed.wordCount).toBeGreaterThan(80);
    const types = parsed.jsonLd.flatMap((block) =>
      block.nodes.flatMap((node) => {
        const value = node["@type"];
        return typeof value === "string" ? [value] : [];
      }),
    );
    expect(types).toEqual(expect.arrayContaining(["Organization", "WebSite", "SoftwareApplication"]));
  });

  it("flags invalid JSON-LD without throwing", () => {
    const parsed = parseHtml(`<script type="application/ld+json">{ nope </script>`);
    expect(parsed.jsonLd[0]?.valid).toBe(false);
  });

  it("detects SPA shells and enable-JavaScript messages", () => {
    const parsed = parseHtml(`<!doctype html><html><body><div id="root"></div><p>You need to enable JavaScript to run this app.</p></body></html>`);
    expect(parsed.spaMarkers.some((marker) => marker.includes("root"))).toBe(true);
    expect(parsed.spaMarkers).toContain("enable JavaScript message");
  });

  it("detects nested JSON-LD entity types and sameAs links", () => {
    const nodes = flattenJsonLd({
      "@type": "WebPage",
      publisher: {
        "@type": "Organization",
        name: "Northstar",
        sameAs: ["https://www.linkedin.com/company/northstar-analytics"],
      },
    });
    const org = nodes.find((node) => node["@type"] === "Organization");
    expect(org?.sameAs).toEqual(["https://www.linkedin.com/company/northstar-analytics"]);
  });

  it("detects bot-prefixed X-Robots-Tag noindex directives", () => {
    const read = (header: string) => readRobotsDirectives({ headers: [header], trackedBots: ["Googlebot"] }).noindex;
    expect(read("googlebot: noindex")).toBe(true);
    expect(read("noindex, nofollow")).toBe(true);
    expect(read("index,follow")).toBe(false);
    expect(directiveWords("noai, NoImageAI")).toEqual(["noai", "noimageai"]);
  });

  it("strips scripts and styles from visible text", () => {
    const parsed = parseHtml(`<html><head><style>body{color:red}</style><script>secret()</script></head><body><p>Visible copy here</p></body></html>`);
    expect(parsed.visibleText).toContain("Visible copy here");
    expect(parsed.visibleText).not.toContain("secret");
    expect(parsed.visibleText).not.toContain("color:red");
  });
});

describe("soft-404 HTML detection", () => {
  it("rejects HTML bodies even when status would be 200", () => {
    expect(looksLikeHtml("text/html", "hello")).toBe(true);
    expect(looksLikeHtml("text/plain", "<!doctype html><html><body>app</body></html>")).toBe(true);
    expect(looksLikeHtml("text/plain", "# Title\n\n> summary")).toBe(false);
  });
});
