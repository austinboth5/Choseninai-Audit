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
  url: string;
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
  };
  schema: {
    blocks: number;
    invalidBlocks: number;
    types: string[];
    sameAs: string[];
    entityTypes: string[];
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
};
