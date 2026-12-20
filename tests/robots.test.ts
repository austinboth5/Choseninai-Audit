import { describe, expect, it } from "vitest";
import {
  evaluateBotAccess,
  evaluatePath,
  parseRobotsTxt,
} from "../src/parse/robots.js";

describe("RFC 9309 robots.txt", () => {
  it("uses the longest matching path rule", () => {
    const parsed = parseRobotsTxt(`
User-agent: foobot
Allow: /example/page/
Disallow: /example/page/disallowed.gif
`);
    expect(evaluatePath(parsed, "foobot", "/example/page/disallowed.gif").allowed).toBe(false);
    expect(evaluatePath(parsed, "foobot", "/example/page/ok").allowed).toBe(true);
  });

  it("lets Allow win a tie against Disallow", () => {
    const parsed = parseRobotsTxt(`
User-agent: *
Disallow: /tmp
Allow: /tmp
`);
    const decision = evaluatePath(parsed, "OAI-SearchBot", "/tmp");
    expect(decision.allowed).toBe(true);
    expect(decision.matchedRule).toBe("Allow: /tmp");
  });

  it("falls back to the wildcard group when a bot has no explicit group", () => {
    const parsed = parseRobotsTxt(`
User-agent: *
Disallow: /

User-agent: OtherBot
Allow: /
`);
    const decision = evaluateBotAccess(parsed, "PerplexityBot");
    expect(decision.status).toBe("blocked");
    expect(decision.group).toBe("wildcard");
  });

  it("prefers an explicit bot group over the wildcard", () => {
    const parsed = parseRobotsTxt(`
User-agent: *
Disallow: /

User-agent: OAI-SearchBot
Allow: /
`);
    expect(evaluateBotAccess(parsed, "OAI-SearchBot").status).toBe("allowed");
    expect(evaluateBotAccess(parsed, "GPTBot").status).toBe("blocked");
  });

  it("merges duplicate groups for the same product token", () => {
    const parsed = parseRobotsTxt(`
User-agent: ExampleBot
Disallow: /foo

User-agent: ExampleBot
Disallow: /baz
`);
    expect(evaluatePath(parsed, "ExampleBot", "/foo").allowed).toBe(false);
    expect(evaluatePath(parsed, "ExampleBot", "/baz").allowed).toBe(false);
    expect(evaluatePath(parsed, "ExampleBot", "/ok").allowed).toBe(true);
  });

  it("supports * and $ special characters", () => {
    const parsed = parseRobotsTxt(`
User-agent: *
Disallow: *.gif$
`);
    expect(evaluatePath(parsed, "AnyBot", "/images/a.gif").allowed).toBe(false);
    expect(evaluatePath(parsed, "AnyBot", "/images/a.gif?x=1").allowed).toBe(true);
  });

  it("keeps bots allowed when only utility paths are disallowed", () => {
    const parsed = parseRobotsTxt(`
User-agent: *
Allow: /
Disallow: /wp-admin/
Disallow: /api/
`);
    expect(evaluateBotAccess(parsed, "OAI-SearchBot").status).toBe("allowed");
    expect(evaluateBotAccess(parsed, "GPTBot").status).toBe("allowed");
  });

  it("marks bots partial when substantive content paths are disallowed", () => {
    const blog = parseRobotsTxt(`
User-agent: *
Allow: /
Disallow: /blog/
`);
    const docs = parseRobotsTxt(`
User-agent: *
Allow: /
Disallow: /docs/
`);
    expect(evaluateBotAccess(blog, "OAI-SearchBot").status).toBe("partial");
    expect(evaluateBotAccess(docs, "PerplexityBot").status).toBe("partial");
  });

  it("collects Sitemap directives without ending a group", () => {
    const parsed = parseRobotsTxt(`
User-agent: *
Allow: /
Sitemap: https://example.com/sitemap.xml
`);
    expect(parsed.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
    expect(evaluateBotAccess(parsed, "GPTBot").status).toBe("allowed");
  });
});
