import type { QuoteSource } from "../parse/directives.js";
import type { BotAccess } from "../parse/robots.js";
import type { BotCategory } from "./bots.js";

export type Severity = "P0 Blocking" | "P1 High" | "P2 Polish";

export type Finding = {
  id: string;
  severity: Severity;
  title: string;
  explanation: string;
  fix: string;
};

export type Subscore = {
  id: string;
  label: string;
  score: number;
  max: number;
  skipped?: boolean;
  notes: string[];
};

export type CrawlerResult = {
  token: string;
  category: BotCategory;
  status: BotAccess;
  matchedRule: string | null;
  group: "explicit" | "wildcard" | "none";
  citationCritical: boolean;
};

export type WafProbeResult = {
  label: string;
  userAgent: string;
  status: number | null;
  blocked: boolean;
  challenge: boolean;
  detail: string;
};

export type AuditResult = {
  domain: string;
  /** The site's origin. Site-level checks (robots.txt, sitemap, llms.txt) run here. */
  url: string;
  /** "site" audits the homepage; "page" audits the one page given in `page`. */
  mode: "site" | "page";
  /** The page that page-level checks read: the homepage in site mode. */
  page: {
    requested: string;
    finalUrl: string;
    status: number;
    /** Path and query that robots.txt rules were read for in page mode. */
    path: string;
    truncated: boolean;
  };
  fetchedAt: string;
  score: number;
  maxScore: 100;
  wafSkipped: boolean;
  scaledFrom: number | null;
  subscores: {
    aiCrawlers: Subscore;
    indexability: Subscore;
    schema: Subscore;
    llmsTxt: Subscore;
    waf: Subscore;
  };
  crawlers: CrawlerResult[];
  robots: {
    status: number | null;
    reachable: boolean;
    unavailable: boolean;
    unreachable: boolean;
    sitemaps: string[];
  };
  indexability: {
    sitemapXml: { url: string; ok: boolean; status: number | null; detail: string };
    metaRobots: string | null;
    xRobotsTag: string | null;
    canonical: string | null;
    title: string | null;
    description: string | null;
    wordCount: number;
    spaMarkers: string[];
    /** noindex or none, read as whole, scoped directives. */
    noindex: boolean;
    /** Google is told not to quote this page. */
    noSnippet: boolean;
    noSnippetSources: QuoteSource[];
    nosnippetShare: number | null;
  };
  schema: {
    blocks: number;
    invalidBlocks: number;
    types: string[];
    sameAs: string[];
    entityTypes: string[];
    /** Organization, WebSite, and sameAs expectations are homepage checks; a page audit skips them. */
    entityChecksSkipped: boolean;
  };
  llmsTxt: {
    llms: {
      url: string;
      status: number | null;
      present: boolean;
      soft404: boolean;
      bytes: number;
      wordCount: number;
      hasH1: boolean;
      hasBlockquote: boolean;
      sectionLinks: number;
    };
    llmsFull: {
      url: string;
      status: number | null;
      present: boolean;
      soft404: boolean;
      bytes: number;
      wordCount: number;
    };
  };
  waf: {
    skipped: boolean;
    label: "UA-based probe (not IP-verified crawler traffic)";
    probes: WafProbeResult[];
  };
  findings: Finding[];
  p0Count: number;
};

export type AuditOptions = {
  timeoutMs?: number;
  includeWafCheck?: boolean;
  /** A path or same-site URL to audit instead of the homepage. */
  page?: string;
};
