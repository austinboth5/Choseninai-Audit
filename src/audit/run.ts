import { AuditError, NetworkError, SsrfError } from "../errors.js";
import type { HttpDeps } from "../net/fetch.js";
import { defaultHttpDeps, safeFetch } from "../net/fetch.js";
import { normalizeTarget, originOf, resolvePageUrl } from "../net/url.js";
import { readPageDirectives } from "../parse/directives.js";
import { parseHtml, directiveWords, jsonLdSameAs, jsonLdTypes } from "../parse/html.js";
import { analyzeLlmsTxt, looksLikeHtml } from "../parse/llms.js";
import {
  evaluateBotAccess,
  evaluatePath,
  parseRobotsTxt,
  type ParsedRobots,
} from "../parse/robots.js";
import { DEFAULT_TIMEOUT_MS } from "../version.js";
import {
  ALL_BOTS,
  BASELINE_USER_AGENT,
  WAF_PROBE_BOTS,
  WAF_USER_AGENTS,
} from "./bots.js";
import type {
  AuditOptions,
  AuditResult,
  CrawlerResult,
  Finding,
  WafProbeResult,
} from "./types.js";

const ENTITY_TYPES = new Set(["Organization", "Person", "SoftwareApplication", "Product"]);

function finding(
  id: string,
  severity: Finding["severity"],
  title: string,
  explanation: string,
  fix: string,
): Finding {
  return { id, severity, title, explanation, fix };
}

function half(points: number): number {
  return Math.round(points / 2);
}

function looksLikeXml(contentType: string | null, body: string): boolean {
  if (looksLikeHtml(contentType, body)) return false;
  const sample = body.trim().slice(0, 500).toLowerCase();
  return (
    sample.startsWith("<?xml") ||
    sample.includes("<urlset") ||
    sample.includes("<sitemapindex")
  );
}

function detectChallenge(status: number, headers: Headers, body: string): boolean {
  if (headers.get("cf-mitigated")?.toLowerCase() === "challenge") return true;
  const sample = body.slice(0, 4000).toLowerCase();
  if (sample.includes("just a moment...")) return true;
  if (sample.includes("cf-turnstile") || sample.includes("challenge-platform")) return true;
  if (sample.includes("captcha") && (status === 403 || status === 503)) return true;
  if (headers.get("server")?.toLowerCase().includes("cloudflare") && status === 403) {
    if (sample.includes("attention required") || sample.includes("cf-browser-verification")) {
      return true;
    }
  }
  return false;
}

async function fetchOptional(
  url: string,
  timeoutMs: number,
  deps: HttpDeps,
  userAgent?: string,
) {
  try {
    return await safeFetch(url, { timeoutMs, userAgent }, deps);
  } catch (error) {
    if (error instanceof SsrfError) throw error;
    return null;
  }
}

function robotsSnippetAllowSearch(): string {
  return [
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: Claude-SearchBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: *",
    "Allow: /",
    "Sitemap: https://example.com/sitemap.xml",
  ].join("\n");
}

function organizationSnippet(domain: string): string {
  return [
    '<script type="application/ld+json">',
    "{",
    '  "@context": "https://schema.org",',
    '  "@type": "Organization",',
    `  "name": "Example",`,
    `  "url": "https://${domain}",`,
    '  "sameAs": [',
    '    "https://www.linkedin.com/company/example",',
    '    "https://x.com/example"',
    "  ]",
    "}",
    "</script>",
  ].join("\n");
}

/** Points each crawler is worth in the 30-point AI crawlers subscore. Training bots are worth 0. */
function crawlerPoints(crawler: CrawlerResult): number {
  if (crawler.category === "index") return 4;
  if (crawler.category === "search") return crawler.citationCritical ? 3 : 2;
  if (crawler.category === "live") return 3;
  return 0;
}

/**
 * robots.txt access for every bot. `pagePath` (path and query) reads the rules for that one page: allowed or blocked.
 * Without it the site-wide view applies: the homepage, plus "partial" when other public paths are blocked.
 */
function crawlerResults(
  parsed: ParsedRobots,
  robotsUnreachable: boolean,
  robotsUnavailable: boolean,
  pagePath: string | null,
): CrawlerResult[] {
  return ALL_BOTS.map((bot) => {
    const base = { token: bot.token, category: bot.category, citationCritical: bot.citationCritical };
    if (robotsUnreachable) {
      return {
        ...base,
        status: "blocked" as const,
        matchedRule: "robots.txt unreachable (RFC 9309 assumes complete disallow)",
        group: "none" as const,
      };
    }
    if (robotsUnavailable) {
      return {
        ...base,
        status: "allowed" as const,
        matchedRule: "robots.txt unavailable (RFC 9309 allows access)",
        group: "none" as const,
      };
    }
    if (pagePath !== null) {
      const decision = evaluatePath(parsed, bot.token, pagePath);
      return {
        ...base,
        status: decision.allowed ? ("allowed" as const) : ("blocked" as const),
        matchedRule: decision.matchedRule,
        group: decision.group,
      };
    }
    const access = evaluateBotAccess(parsed, bot.token);
    return { ...base, status: access.status, matchedRule: access.matchedRule, group: access.group };
  });
}

const INDEX_BOT_WHY: Record<string, string> = {
  Googlebot:
    "Google's AI Overviews and AI Mode are built from what Googlebot reads. If Googlebot can't crawl it, Google search and its AI answers can't show or quote it.",
  Bingbot:
    "Bing's index feeds Bing search and Copilot, and assistants that search the web lean on search indexes such as Bing's. If Bingbot can't crawl it, those answers are less likely to find it.",
};

export async function runAudit(
  target: string,
  options: AuditOptions = {},
  deps: HttpDeps = defaultHttpDeps,
): Promise<AuditResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const includeWafCheck = options.includeWafCheck !== false;
  const start = normalizeTarget(target);
  const origin = originOf(start);
  const domain = start.hostname;
  const findings: Finding[] = [];

  const robotsUrl = `${origin}/robots.txt`;
  const homeUrl = `${origin}/`;
  // An optional page on the same site. A page that is the homepage itself runs as a normal site audit.
  const pageTarget = options.page === undefined ? null : resolvePageUrl(start, options.page);
  const pageMode = pageTarget !== null && !(pageTarget.pathname === "/" && pageTarget.search === "");
  const pageUrl = pageMode && pageTarget ? pageTarget.toString() : homeUrl;
  const pagePath = pageMode && pageTarget ? `${pageTarget.pathname}${pageTarget.search}` : "/";
  const subject = pageMode ? "This page" : "Homepage";
  const subjectLower = pageMode ? "this page" : "the homepage";
  const subjectOwn = pageMode ? "This page's" : "Homepage";
  const sitemapUrl = `${origin}/sitemap.xml`;
  const llmsUrl = `${origin}/llms.txt`;
  const llmsFullUrl = `${origin}/llms-full.txt`;

  let robotsStatus: number | null = null;
  let robotsBody = "";
  let robotsUnreachable = false;
  let robotsUnavailable = false;
  let parsedRobots: ParsedRobots = { groups: [], sitemaps: [] };

  try {
    const robotsRes = await safeFetch(robotsUrl, { timeoutMs }, deps);
    robotsStatus = robotsRes.status;
    robotsBody = robotsRes.body;
    if (robotsRes.status >= 500) {
      robotsUnreachable = true;
    } else if (robotsRes.status >= 400) {
      robotsUnavailable = true;
    } else if (looksLikeHtml(robotsRes.headers.get("content-type"), robotsRes.body)) {
      robotsUnavailable = true;
      findings.push(
        finding(
          "robots-soft-404",
          "P1 High",
          "robots.txt looks like an HTML soft-404",
          "The /robots.txt URL returned HTML instead of a robots.txt document, so crawler rules cannot be trusted.",
          "Serve a real text/plain robots.txt at /robots.txt (HTTP 200) or a genuine 404. Do not rewrite missing files to the HTML app shell.",
        ),
      );
    } else {
      parsedRobots = parseRobotsTxt(robotsBody);
    }
  } catch (error) {
    if (error instanceof SsrfError) throw error;
    robotsUnreachable = true;
    robotsStatus = null;
  }

  let home;
  try {
    home = await safeFetch(pageUrl, { timeoutMs, userAgent: BASELINE_USER_AGENT }, deps);
  } catch (error) {
    if (error instanceof SsrfError || error instanceof NetworkError || error instanceof AuditError) {
      throw error;
    }
    throw new NetworkError(`Failed to fetch ${pageMode ? "page" : "homepage"} ${pageUrl}`);
  }
  if (pageMode && (home.status === 404 || home.status === 410)) {
    throw new AuditError(`${pageUrl} returned HTTP ${home.status}. Check the page address and try again.`);
  }

  const html = parseHtml(home.body);
  const xRobots = home.headers.get("x-robots-tag");
  const allDirectives = [...directiveWords(html.metaRobots), ...directiveWords(xRobots)];
  const pageDirectives = readPageDirectives({
    html: home.body,
    xRobotsTag: xRobots,
    truncated: home.truncated,
    trackedBots: ALL_BOTS.map((bot) => bot.token),
  });

  const crawlers = crawlerResults(parsedRobots, robotsUnreachable, robotsUnavailable, pageMode ? pagePath : null);
  const where = pageMode ? " for this page" : "";

  // --- AI Crawlers score (30) ---
  // Search bots (Googlebot, Bingbot) 2 × 4; Search/RAG citation bots 3 × 3; other Search/RAG 2 × 2; Live 3 × 3.
  // Training bots never change this score.
  let crawlerScore = 0;
  for (const crawler of crawlers) {
    const full = crawlerPoints(crawler);
    if (crawler.status === "allowed") crawlerScore += full;
    else if (crawler.status === "partial") crawlerScore += half(full);
  }

  for (const crawler of crawlers) {
    if (crawler.category === "index") {
      if (crawler.status === "blocked") {
        findings.push(
          finding(
            `block-${crawler.token}`,
            "P0 Blocking",
            `${crawler.token} is blocked in robots.txt${where}`,
            `${crawler.token} is a search bot, not an AI crawler, but AI answers depend on it. ${INDEX_BOT_WHY[crawler.token] ?? ""}`.trim(),
            `User-agent: ${crawler.token}\nAllow: /`,
          ),
        );
      } else if (crawler.status === "partial") {
        findings.push(
          finding(
            `partial-${crawler.token}`,
            "P1 High",
            `${crawler.token} is only partially allowed`,
            `${crawler.token} can fetch / but robots.txt blocks other public paths. ${INDEX_BOT_WHY[crawler.token] ?? ""}`.trim(),
            `User-agent: ${crawler.token}\nAllow: /\n# Remove broad Disallow rules that hide public marketing or docs paths.`,
          ),
        );
      }
      continue;
    }
    if (crawler.citationCritical && crawler.status === "blocked") {
      findings.push(
        finding(
          `block-${crawler.token}`,
          "P0 Blocking",
          `${crawler.token} is blocked in robots.txt${where}`,
          `${crawler.token} is a Search/RAG citation crawler. Blocking it prevents AI search engines from retrieving pages for answers and citations.`,
          robotsSnippetAllowSearch().replaceAll("example.com", domain),
        ),
      );
    } else if (crawler.citationCritical && crawler.status === "partial") {
      findings.push(
        finding(
          `partial-${crawler.token}`,
          "P1 High",
          `${crawler.token} is only partially allowed`,
          `${crawler.token} can fetch / but robots.txt still disallows other paths. Citation crawlers may miss documentation and product pages.`,
          `User-agent: ${crawler.token}\nAllow: /\n# Remove broad Disallow rules that hide public marketing or docs paths.`,
        ),
      );
    } else if (crawler.category === "search" && crawler.status === "blocked") {
      findings.push(
        finding(
          `block-${crawler.token}`,
          "P1 High",
          `${crawler.token} is blocked in robots.txt${where}`,
          `${crawler.token} is a Search/RAG crawler. Blocking it reduces visibility in that engine's AI answers.`,
          `User-agent: ${crawler.token}\nAllow: /`,
        ),
      );
    } else if (crawler.category === "live" && crawler.status !== "allowed") {
      findings.push(
        finding(
          `live-${crawler.token}`,
          "P1 High",
          `${crawler.token} live user-fetch is ${crawler.status}${where}`,
          `${crawler.token} fetches pages when a user asks an assistant to open a URL. Blocking it stops on-demand page reads.`,
          `User-agent: ${crawler.token}\nAllow: /`,
        ),
      );
    } else if (crawler.category === "training" && crawler.status === "blocked") {
      findings.push(
        finding(
          `training-${crawler.token}`,
          "P2 Polish",
          `${crawler.token} training crawl is blocked${where} (informational)`,
          `Blocking ${crawler.token} is an intentional training opt-out. It does not reduce the AI Search Readiness score.`,
          `# Optional: keep training opt-out while allowing search/citation bots\nUser-agent: ${crawler.token}\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /`,
        ),
      );
    }
  }

  if (robotsUnreachable) {
    findings.push(
      finding(
        "robots-unreachable",
        "P0 Blocking",
        "robots.txt is unreachable",
        "RFC 9309 tells crawlers to assume complete disallow when robots.txt cannot be fetched (5xx or network failure).",
        "Serve https://example.com/robots.txt with HTTP 200 and a stable text/plain body.".replace(
          "example.com",
          domain,
        ),
      ),
    );
  } else if (robotsUnavailable && robotsStatus === 404) {
    findings.push(
      finding(
        "robots-missing",
        "P2 Polish",
        "robots.txt is missing",
        "A missing robots.txt is treated as allow-all, but publishing one makes crawler policy explicit and lets you list a Sitemap.",
        robotsSnippetAllowSearch().replaceAll("example.com", domain),
      ),
    );
  }

  // --- Indexability (20) ---
  // Sitemap directive 1, sitemap.xml 3, indexable 4, quotable by Google 2, canonical 1, title 2,
  // description 2, text in plain HTML up to 5.
  let indexScore = 0;
  if (parsedRobots.sitemaps.length > 0) indexScore += 1;
  else {
    findings.push(
      finding(
        "robots-sitemap-missing",
        "P2 Polish",
        "robots.txt has no Sitemap directive",
        "Sitemap directives help crawlers discover canonical URLs quickly.",
        `Sitemap: ${origin}/sitemap.xml`,
      ),
    );
  }

  const sitemapCandidates = [
    sitemapUrl,
    ...parsedRobots.sitemaps.filter((item) => item !== sitemapUrl),
  ];
  let sitemapOk = false;
  let sitemapStatus: number | null = null;
  let sitemapDetail = "not fetched";
  let sitemapChecked = sitemapUrl;
  for (const candidate of sitemapCandidates.slice(0, 3)) {
    let resolved: string;
    try {
      resolved = normalizeTarget(new URL(candidate, `${origin}/`).toString()).toString();
    } catch (error) {
      if (error instanceof SsrfError) {
        sitemapDetail = `Sitemap URL blocked: ${candidate}`;
        continue;
      }
      continue;
    }
    const res = await fetchOptional(resolved, timeoutMs, deps);
    sitemapChecked = resolved;
    if (!res) {
      sitemapDetail = "fetch failed";
      continue;
    }
    sitemapStatus = res.status;
    if (res.status >= 200 && res.status < 300 && looksLikeXml(res.headers.get("content-type"), res.body)) {
      sitemapOk = true;
      sitemapDetail = "valid XML sitemap";
      break;
    }
    if (looksLikeHtml(res.headers.get("content-type"), res.body)) {
      sitemapDetail = "HTML soft-404 (not a sitemap)";
    } else {
      sitemapDetail = `HTTP ${res.status} without sitemap XML`;
    }
  }
  if (sitemapOk) indexScore += 3;
  else {
    findings.push(
      finding(
        "sitemap-xml",
        "P1 High",
        "sitemap.xml is missing or not valid XML",
        `Checked ${sitemapChecked}: ${sitemapDetail}. HTML app shells served as /sitemap.xml are treated as soft-404s.`,
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${origin}/</loc></url>\n</urlset>`,
      ),
    );
  }

  const noindex = pageDirectives.noindex;
  const noai = allDirectives.some((item) => item === "noai" || item === "noimageai");
  if (!noindex) indexScore += 4;
  else {
    findings.push(
      finding(
        "noindex",
        "P0 Blocking",
        `${subject} is marked noindex`,
        "A robots meta tag or the X-Robots-Tag header says noindex (or none), which keeps the page out of search indexes that AI answers cite.",
        '<meta name="robots" content="index,follow">\n# Also remove noindex from the X-Robots-Tag response header.',
      ),
    );
  }
  // "Don't quote me" tags. Only Google documents obeying them, so the wording names Google. A noindex
  // page reports only the noindex and earns neither point.
  const noSnippet = !noindex && pageDirectives.noSnippet;
  if (!noindex && !noSnippet) indexScore += 2;
  if (noSnippet) {
    const share =
      pageDirectives.noSnippetSources.includes("data-nosnippet") && pageDirectives.nosnippetShare !== null
        ? ` data-nosnippet covers ${Math.round(pageDirectives.nosnippetShare * 100)}% of the main text.`
        : "";
    const tagged = pageDirectives.noSnippetSources.some((source) => source !== "data-nosnippet");
    const marked = pageDirectives.noSnippetSources.includes("data-nosnippet");
    const hidden = [
      ...(tagged ? ["text from a page marked nosnippet or max-snippet:0"] : []),
      ...(marked ? ["text inside data-nosnippet parts"] : []),
    ].join(", or ");
    findings.push(
      finding(
        "nosnippet",
        "P1 High",
        `${subject} tells Google not to quote it`,
        `Found in: ${pageDirectives.noSnippetSources.join(", ")}.${share} Google does not show ${hidden} in search results, AI Overviews, or AI Mode. Other AI makers do not say they follow these tags, so this is about Google only.`,
        '<meta name="robots" content="max-snippet:-1">\n# Remove nosnippet and max-snippet:0 from the robots and googlebot meta tags and the X-Robots-Tag header.\n# Keep data-nosnippet only on small parts you must hide.',
      ),
    );
  }
  if (noai) {
    findings.push(
      finding(
        "noai",
        "P1 High",
        `${subject} sends noai / noimageai`,
        "noai and noimageai ask some AI systems not to use the page. That can suppress citations even when robots.txt allows crawling.",
        '<meta name="robots" content="index,follow">\n# Remove noai and noimageai unless the opt-out is intentional.',
      ),
    );
  }

  if (html.canonical) indexScore += 1;
  else {
    findings.push(
      finding(
        "canonical-missing",
        "P2 Polish",
        "Missing rel=canonical",
        "A canonical URL helps crawlers consolidate duplicates before citation.",
        `<link rel="canonical" href="${pageUrl}">`,
      ),
    );
  }

  if (html.title) indexScore += 2;
  else {
    findings.push(
      finding(
        "title-missing",
        "P1 High",
        "Missing <title>",
        pageMode
          ? "The page title is the first thing crawlers read about the page."
          : "The homepage title is a primary entity signal in raw HTML.",
        `<title>Example — category</title>`,
      ),
    );
  }

  if (html.description) indexScore += 2;
  else {
    findings.push(
      finding(
        "description-missing",
        "P2 Polish",
        "Missing meta description",
        "A meta description gives crawlers a concise summary in raw HTML.",
        '<meta name="description" content="One-sentence summary of the product and who it is for.">',
      ),
    );
  }

  const spaShell =
    html.spaMarkers.some((marker) => marker.startsWith("empty #")) ||
    html.spaMarkers.includes("enable JavaScript message");
  if (html.wordCount >= 120 && !spaShell) indexScore += 5;
  else if (html.wordCount >= 40 && !spaShell) indexScore += 3;
  else if (html.wordCount >= 40) indexScore += 1;

  if (spaShell) {
    findings.push(
      finding(
        "ssr-shell",
        "P0 Blocking",
        `${subject} looks like a JS-only SPA shell`,
        `Raw HTML visible word count is ${html.wordCount}. Markers: ${html.spaMarkers.join(", ") || "none"}. Many AI crawlers do not execute JavaScript, so they see an empty page.`,
        `Server-render or prerender ${subjectLower} so the raw HTML includes the headline, product summary, and primary copy.\n<!-- Avoid empty roots such as: <div id=\"root\"></div> -->`,
      ),
    );
  } else if (html.wordCount < 40) {
    findings.push(
      finding(
        "thin-html-content",
        "P1 High",
        `${subjectOwn} raw HTML has very little visible copy`,
        `Only ${html.wordCount} visible words were found after stripping scripts, styles, and tags. The page is server-rendered, but the copy is too thin for reliable citation.`,
        "Include the product headline, who it is for, and a short feature summary in the server-rendered HTML.",
      ),
    );
  } else if (html.wordCount < 120) {
    findings.push(
      finding(
        "ssr-thin",
        "P1 High",
        `${subjectOwn} raw HTML has thin visible copy`,
        `Only ${html.wordCount} visible words were found after stripping scripts, styles, and tags. Aim for a readable SSR summary.`,
        "Include the product headline, who it is for, and a short feature summary in the server-rendered HTML.",
      ),
    );
  }

  // --- Schema (20) ---
  let schemaScore = 0;
  const validBlocks = html.jsonLd.filter((block) => block.valid);
  const invalidBlocks = html.jsonLd.filter((block) => !block.valid);
  const nodes = validBlocks.flatMap((block) => block.nodes);
  const types = [...new Set(nodes.flatMap((node) => jsonLdTypes(node)))];
  const entityNodes = nodes.filter((node) => jsonLdTypes(node).some((type) => ENTITY_TYPES.has(type)));
  const sameAs = [...new Set(entityNodes.flatMap((node) => jsonLdSameAs(node)))];

  // Organization, WebSite, and sameAs belong to the homepage. A page audit checks only that its JSON-LD
  // parses and names a useful type, so its schema subscore is out of 6, and the total is scaled to 100.
  const schemaMax = pageMode ? 6 : 20;
  if (html.jsonLd.length > 0 && invalidBlocks.length === 0) schemaScore += 4;
  else if (validBlocks.length > 0) schemaScore += 2;
  if (invalidBlocks.length > 0) {
    findings.push(
      finding(
        "jsonld-invalid",
        "P1 High",
        `Invalid JSON-LD on ${subjectLower}`,
        `${invalidBlocks.length} application/ld+json block(s) failed JSON.parse: ${invalidBlocks[0]?.error ?? "invalid JSON"}.`,
        '<script type="application/ld+json">\n{ "@context": "https://schema.org", "@type": "Organization", "name": "Example" }\n</script>',
      ),
    );
  }
  if (html.jsonLd.length === 0 && pageMode) {
    findings.push(
      finding(
        "jsonld-missing",
        "P2 Polish",
        "No JSON-LD found on this page",
        "Structured data tells crawlers what the page is, for example a Product, an FAQPage, or an Article.",
        `<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "WebPage",\n  "name": "Page title",\n  "url": "${pageUrl}"\n}\n</script>`,
      ),
    );
  } else if (html.jsonLd.length === 0) {
    findings.push(
      finding(
        "jsonld-missing",
        "P1 High",
        "No JSON-LD found on the homepage",
        "AI systems use structured data to anchor the brand entity. Add Organization (or Product / SoftwareApplication) JSON-LD.",
        organizationSnippet(domain),
      ),
    );
  }

  if (pageMode) {
    // Homepage-only entity checks are skipped on a page audit.
  } else if (entityNodes.length > 0) schemaScore += 6;
  else if (html.jsonLd.length > 0) {
    findings.push(
      finding(
        "entity-schema-missing",
        "P1 High",
        "Missing core entity schema",
        "No Organization, Person, SoftwareApplication, or Product JSON-LD node was found.",
        organizationSnippet(domain),
      ),
    );
  }

  if (pageMode) {
    // WebSite schema is a homepage check.
  } else if (types.includes("WebSite")) schemaScore += 3;
  else {
    findings.push(
      finding(
        "website-schema-missing",
        "P2 Polish",
        "Missing WebSite JSON-LD",
        "WebSite schema helps connect the homepage to the brand entity.",
        `<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "WebSite",\n  "name": "Example",\n  "url": "${origin}/"\n}\n</script>`,
      ),
    );
  }

  if (pageMode) {
    // sameAs is a homepage check.
  } else if (sameAs.length > 0) schemaScore += 5;
  else if (entityNodes.length > 0) {
    findings.push(
      finding(
        "sameas-missing",
        "P1 High",
        "Entity schema is missing sameAs links",
        "sameAs URLs (LinkedIn, X, Wikipedia, Crunchbase, app stores) anchor the entity across the web.",
        organizationSnippet(domain),
      ),
    );
  }

  const bonusTypes = ["FAQPage", "Product", "SoftwareApplication", "Article"];
  if (bonusTypes.some((type) => types.includes(type))) schemaScore += 2;

  // --- llms.txt (15) ---
  let llmsScore = 0;
  const llmsRes = await fetchOptional(llmsUrl, timeoutMs, deps);
  const llmsSoft =
    llmsRes !== null &&
    llmsRes.status >= 200 &&
    llmsRes.status < 300 &&
    looksLikeHtml(llmsRes.headers.get("content-type"), llmsRes.body);
  const llmsPresent =
    llmsRes !== null && llmsRes.status >= 200 && llmsRes.status < 300 && !llmsSoft;
  const llmsAnalysis = llmsPresent ? analyzeLlmsTxt(llmsRes.body) : analyzeLlmsTxt("");

  if (llmsPresent) {
    llmsScore += 6;
    if (llmsAnalysis.hasH1) llmsScore += 2;
    if (llmsAnalysis.hasBlockquote) llmsScore += 2;
    if (llmsAnalysis.sectionLinks > 0) llmsScore += 2;
    if (!llmsAnalysis.hasH1 || !llmsAnalysis.hasBlockquote || llmsAnalysis.sectionLinks === 0) {
      findings.push(
        finding(
          "llms-structure",
          "P2 Polish",
          "llms.txt is missing recommended Markdown structure",
          "A useful llms.txt starts with an H1 title, a blockquote summary, and Markdown links to key sections.",
          `# Example\n\n> One-sentence summary of the product.\n\n## Docs\n\n- [Quickstart](${origin}/docs)\n- [Pricing](${origin}/pricing)`,
        ),
      );
    }
  } else {
    findings.push(
      finding(
        "llms-missing",
        llmsSoft ? "P1 High" : "P2 Polish",
        llmsSoft ? "/llms.txt is an HTML soft-404" : "/llms.txt is missing",
        llmsSoft
          ? "The server returned HTTP 200 with HTML, which looks like a single-page-app fallback rather than a real llms.txt file."
          : "llms.txt is an emerging convention for pointing language models at canonical product docs.",
        `# Example\n\n> One-sentence summary of the product.\n\n## Docs\n\n- [Quickstart](${origin}/docs)`,
      ),
    );
  }

  const llmsFullRes = await fetchOptional(llmsFullUrl, timeoutMs, deps);
  const llmsFullSoft =
    llmsFullRes !== null &&
    llmsFullRes.status >= 200 &&
    llmsFullRes.status < 300 &&
    looksLikeHtml(llmsFullRes.headers.get("content-type"), llmsFullRes.body);
  const llmsFullPresent =
    llmsFullRes !== null &&
    llmsFullRes.status >= 200 &&
    llmsFullRes.status < 300 &&
    !llmsFullSoft;
  if (llmsFullPresent) llmsScore += 3;
  else {
    findings.push(
      finding(
        "llms-full-missing",
        "P2 Polish",
        llmsFullSoft ? "/llms-full.txt is an HTML soft-404" : "/llms-full.txt is missing",
        "llms-full.txt can carry a longer Markdown dump of public docs for model consumption.",
        `# Example full notes\n\n> Expanded product documentation for language models.\n\n## Overview\n\nPublic details that should be quotable.`,
      ),
    );
  }

  // --- WAF (15) ---
  const wafProbes: WafProbeResult[] = [];
  let wafScore = 0;
  if (!includeWafCheck) {
    wafScore = 0;
  } else {
    // The page was already fetched with the baseline browser UA above; reuse it instead of a second request.
    const baseline = home;
    const baselineOk = Boolean(baseline && baseline.status > 0 && baseline.status < 400);
    if (baselineOk) wafScore += 3;
    wafProbes.push({
      label: "baseline-browser",
      userAgent: BASELINE_USER_AGENT,
      status: baseline?.status ?? null,
      blocked: !baselineOk,
      challenge: baseline
        ? detectChallenge(baseline.status, baseline.headers, baseline.body)
        : false,
      detail: baseline ? `HTTP ${baseline.status}` : "request failed",
    });

    for (const bot of WAF_PROBE_BOTS) {
      const ua = WAF_USER_AGENTS[bot];
      const res = await fetchOptional(pageUrl, timeoutMs, deps, ua);
      const challenge = res ? detectChallenge(res.status, res.headers, res.body) : false;
      const blocked =
        !res || res.status === 403 || res.status === 429 || res.status === 503 || challenge;
      if (!blocked) wafScore += 2;
      else {
        findings.push(
          finding(
            `waf-${bot}`,
            bot === "OAI-SearchBot" || bot === "PerplexityBot" ? "P0 Blocking" : "P1 High",
            `${bot} UA probe was blocked or challenged`,
            `UA-based probe (not IP-verified crawler traffic) received ${res ? `HTTP ${res.status}` : "a failed request"}${challenge ? " with a WAF/challenge signature" : ""}.`,
            `# Allow verified AI crawler traffic in the WAF / bot manager.\n# This check only compares User-Agent strings; confirm with the vendor's published IP ranges.\n# Cloudflare example: skip Bot Fight Mode / challenge for known AI crawler UAs after verifying IPs.`,
          ),
        );
      }
      wafProbes.push({
        label: bot,
        userAgent: ua,
        status: res?.status ?? null,
        blocked,
        challenge,
        detail: res
          ? `HTTP ${res.status}${challenge ? " challenge" : ""}`
          : "request failed",
      });
    }

    const anyChallenge = wafProbes.some((probe) => probe.challenge);
    if (!anyChallenge) wafScore += 2;
    else {
      findings.push(
        finding(
          "waf-challenge",
          "P1 High",
          "WAF challenge signatures detected",
          "One or more responses included Cloudflare/WAF challenge markers such as cf-mitigated: challenge, “Just a moment...”, or Turnstile/captcha interstitials.",
          "Exempt verified crawler IPs from interstitial challenges on public marketing pages.",
        ),
      );
    }
  }

  const rawWithoutWaf = crawlerScore + indexScore + schemaScore + llmsScore;
  const raw = includeWafCheck ? rawWithoutWaf + wafScore : rawWithoutWaf;
  const rawMax = 30 + 20 + schemaMax + 15 + (includeWafCheck ? 15 : 0);
  const scaledFrom = rawMax === 100 ? null : rawMax;
  const score = rawMax === 100 ? raw : Math.round((raw / rawMax) * 100);

  const p0Count = findings.filter((item) => item.severity === "P0 Blocking").length;

  return {
    domain,
    url: origin,
    mode: pageMode ? "page" : "site",
    page: {
      requested: pageUrl,
      finalUrl: home.url,
      status: home.status,
      path: pagePath,
      truncated: home.truncated,
    },
    fetchedAt: new Date().toISOString(),
    score,
    maxScore: 100,
    wafSkipped: !includeWafCheck,
    scaledFrom,
    subscores: {
      aiCrawlers: {
        id: "aiCrawlers",
        label: "AI Crawlers",
        score: crawlerScore,
        max: 30,
        notes: [
          "Search bots AI answers depend on (Googlebot, Bingbot): 2 bots × 4 pts; Search/RAG citation bots: 3 × 3 pts; other Search/RAG: 2 × 2 pts; Live user-fetch: 3 × 3 pts.",
          "Training bot blocks are informational and do not reduce this score.",
          ...(pageMode ? ["robots.txt rules were read for this page's path only."] : []),
        ],
      },
      indexability: {
        id: "indexability",
        label: "Indexability & Raw HTML/SSR",
        score: indexScore,
        max: 20,
        notes: [
          "Sitemap directive 1, sitemap.xml 3, indexable 4, quotable by Google 2, canonical 1, title 2, description 2, SSR content up to 5.",
        ],
      },
      schema: {
        id: "schema",
        label: "Schema & Entity Anchoring",
        score: schemaScore,
        max: schemaMax,
        notes: pageMode
          ? [
              "Valid JSON-LD 4, FAQ/Product/SoftwareApplication/Article 2.",
              "Organization, WebSite, and sameAs are homepage checks and are skipped on a page audit.",
            ]
          : ["Valid JSON-LD 4, entity type 6, WebSite 3, sameAs 5, FAQ/Product/SoftwareApplication/Article 2."],
      },
      llmsTxt: {
        id: "llmsTxt",
        label: "llms.txt Hygiene",
        score: llmsScore,
        max: 15,
        notes: ["llms.txt present 6, H1 2, blockquote 2, section links 2, llms-full.txt 3."],
      },
      waf: {
        id: "waf",
        label: "WAF / Live Access",
        score: includeWafCheck ? wafScore : 0,
        max: 15,
        skipped: !includeWafCheck,
        notes: includeWafCheck
          ? [
              "UA-based probe (not IP-verified crawler traffic).",
              "Baseline 3, five AI UAs × 2, no challenge signatures 2.",
            ]
          : [`Skipped via --no-waf / includeWafCheck: false. Remaining ${rawMax} points were rescaled to 100.`],
      },
    },
    crawlers,
    robots: {
      status: robotsStatus,
      reachable: !robotsUnreachable && !robotsUnavailable,
      unavailable: robotsUnavailable,
      unreachable: robotsUnreachable,
      sitemaps: parsedRobots.sitemaps,
    },
    indexability: {
      sitemapXml: {
        url: sitemapChecked,
        ok: sitemapOk,
        status: sitemapStatus,
        detail: sitemapDetail,
      },
      metaRobots: html.metaRobots,
      xRobotsTag: xRobots,
      canonical: html.canonical,
      title: html.title,
      description: html.description,
      wordCount: html.wordCount,
      spaMarkers: html.spaMarkers,
      noindex,
      noSnippet,
      noSnippetSources: noSnippet ? pageDirectives.noSnippetSources : [],
      nosnippetShare: pageDirectives.nosnippetShare,
    },
    schema: {
      blocks: html.jsonLd.length,
      invalidBlocks: invalidBlocks.length,
      types,
      sameAs,
      entityTypes: [
        ...new Set(entityNodes.flatMap((node) => jsonLdTypes(node).filter((type) => ENTITY_TYPES.has(type)))),
      ],
      entityChecksSkipped: pageMode,
    },
    llmsTxt: {
      llms: {
        url: llmsUrl,
        status: llmsRes?.status ?? null,
        present: llmsPresent,
        soft404: Boolean(llmsSoft),
        bytes: llmsPresent ? llmsRes?.bytes ?? 0 : 0,
        wordCount: llmsAnalysis.wordCount,
        hasH1: llmsAnalysis.hasH1,
        hasBlockquote: llmsAnalysis.hasBlockquote,
        sectionLinks: llmsAnalysis.sectionLinks,
      },
      llmsFull: {
        url: llmsFullUrl,
        status: llmsFullRes?.status ?? null,
        present: llmsFullPresent,
        soft404: Boolean(llmsFullSoft),
        bytes: llmsFullPresent ? llmsFullRes?.bytes ?? 0 : 0,
        wordCount: llmsFullPresent && llmsFullRes ? analyzeLlmsTxt(llmsFullRes.body).wordCount : 0,
      },
    },
    waf: {
      skipped: !includeWafCheck,
      label: "UA-based probe (not IP-verified crawler traffic)",
      probes: wafProbes,
    },
    findings,
    p0Count,
  };
}

export function checkRobotsTxtReport(result: AuditResult) {
  return {
    domain: result.domain,
    robots: result.robots,
    crawlers: result.crawlers,
    findings: result.findings.filter(
      (item) =>
        item.id.startsWith("block-") ||
        item.id.startsWith("partial-") ||
        item.id.startsWith("live-") ||
        item.id.startsWith("training-") ||
        item.id.startsWith("robots-"),
    ),
  };
}

export async function inspectRobotsTxt(
  target: string,
  options: { timeoutMs?: number } = {},
  deps: HttpDeps = defaultHttpDeps,
) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const start = normalizeTarget(target);
  const origin = originOf(start);
  const robotsUrl = `${origin}/robots.txt`;
  const findings: Finding[] = [];

  let robotsStatus: number | null = null;
  let robotsUnreachable = false;
  let robotsUnavailable = false;
  let parsedRobots: ParsedRobots = { groups: [], sitemaps: [] };

  try {
    const robotsRes = await safeFetch(robotsUrl, { timeoutMs }, deps);
    robotsStatus = robotsRes.status;
    if (robotsRes.status >= 500) {
      robotsUnreachable = true;
    } else if (robotsRes.status >= 400) {
      robotsUnavailable = true;
    } else if (looksLikeHtml(robotsRes.headers.get("content-type"), robotsRes.body)) {
      robotsUnavailable = true;
      findings.push(
        finding(
          "robots-soft-404",
          "P1 High",
          "robots.txt looks like an HTML soft-404",
          "The /robots.txt URL returned HTML instead of a robots.txt document, so crawler rules cannot be trusted.",
          "Serve a real text/plain robots.txt at /robots.txt (HTTP 200) or a genuine 404. Do not rewrite missing files to the HTML app shell.",
        ),
      );
    } else {
      parsedRobots = parseRobotsTxt(robotsRes.body);
    }
  } catch (error) {
    if (error instanceof SsrfError) throw error;
    robotsUnreachable = true;
  }

  const crawlers = crawlerResults(parsedRobots, robotsUnreachable, robotsUnavailable, null);

  return {
    domain: start.hostname,
    robots: {
      status: robotsStatus,
      reachable: !robotsUnreachable && !robotsUnavailable,
      unavailable: robotsUnavailable,
      unreachable: robotsUnreachable,
      sitemaps: parsedRobots.sitemaps,
    },
    crawlers,
    findings,
  };
}

export function checkSchemaReport(result: AuditResult) {
  return {
    url: result.url,
    schema: result.schema,
    findings: result.findings.filter(
      (item) =>
        item.id.startsWith("jsonld-") ||
        item.id.startsWith("entity-") ||
        item.id.startsWith("website-") ||
        item.id.startsWith("sameas-"),
    ),
  };
}

export async function inspectSchema(
  target: string,
  options: { timeoutMs?: number } = {},
  deps: HttpDeps = defaultHttpDeps,
) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = normalizeTarget(target);
  const page = await safeFetch(url.toString(), { timeoutMs }, deps);
  const html = parseHtml(page.body);
  const validBlocks = html.jsonLd.filter((block) => block.valid);
  const invalidBlocks = html.jsonLd.filter((block) => !block.valid);
  const nodes = validBlocks.flatMap((block) => block.nodes);
  const types = [...new Set(nodes.flatMap((node) => jsonLdTypes(node)))];
  const entityNodes = nodes.filter((node) =>
    jsonLdTypes(node).some((type) => ENTITY_TYPES.has(type)),
  );
  const sameAs = [...new Set(entityNodes.flatMap((node) => jsonLdSameAs(node)))];
  const findings: Finding[] = [];

  if (html.jsonLd.length === 0) {
    findings.push(
      finding(
        "jsonld-missing",
        "P1 High",
        "No JSON-LD found on the page",
        "AI systems use structured data to anchor the brand entity.",
        organizationSnippet(url.hostname),
      ),
    );
  }
  if (invalidBlocks.length > 0) {
    findings.push(
      finding(
        "jsonld-invalid",
        "P1 High",
        "Invalid JSON-LD on the page",
        `${invalidBlocks.length} application/ld+json block(s) failed JSON.parse.`,
        '<script type="application/ld+json">\n{ "@context": "https://schema.org", "@type": "Organization", "name": "Example" }\n</script>',
      ),
    );
  }
  if (entityNodes.length === 0 && html.jsonLd.length > 0) {
    findings.push(
      finding(
        "entity-schema-missing",
        "P1 High",
        "Missing core entity schema",
        "No Organization, Person, SoftwareApplication, or Product JSON-LD node was found.",
        organizationSnippet(url.hostname),
      ),
    );
  }
  if (entityNodes.length > 0 && sameAs.length === 0) {
    findings.push(
      finding(
        "sameas-missing",
        "P1 High",
        "Entity schema is missing sameAs links",
        "sameAs URLs anchor the entity across the web.",
        organizationSnippet(url.hostname),
      ),
    );
  }

  return {
    url: page.url,
    status: page.status,
    schema: {
      blocks: html.jsonLd.length,
      invalidBlocks: invalidBlocks.length,
      types,
      sameAs,
      entityTypes: [
        ...new Set(
          entityNodes.flatMap((node) =>
            jsonLdTypes(node).filter((type) => ENTITY_TYPES.has(type)),
          ),
        ),
      ],
    },
    findings,
  };
}
