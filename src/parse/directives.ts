/**
 * Robots directives and "don't quote me" tags. The rules:
 *
 * - Directives are whole words, never substrings: `max-image-preview:none` is not `none`, `noindexer` is not `noindex`.
 * - `noindex` and `none` block indexing. `nosnippet` and `max-snippet:0` block quoting; `max-snippet:-1` and a
 *   positive length do not.
 * - A `robots` meta tag and an unscoped `X-Robots-Tag` apply to everyone. `googlebot` counts for both. A tracked
 *   bot's own scope (an AI crawler, or bingbot) counts for `noindex` only: only Google documents obeying snippet
 *   tags. Any other bot's scope is ignored.
 * - `data-nosnippet` counts only on `span`, `div`, and `section`, only as a real attribute, only when the marked parts
 *   hold at least half the page's main text, and is unknown on a page cut at the size cap.
 */
import { decodeEntities } from "./html.js";
import { asciiLower, elements, startTags, stripComments, stripElements, stripTags } from "./scan.js";

const VALUE_DIRECTIVES = new Set(["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"]);
const AGENT_TOKEN = /^[a-z0-9_-]+$/;
const EVERYONE = new Set(["robots", "*"]);
const GOOGLE = "googlebot";

type Directive = { name: string; value: string | null };

export type DirectiveResult = { noindex: boolean; noSnippet: boolean };

function partDirectives(part: string): Directive[] {
  const colon = part.indexOf(":");
  if (colon === -1) return part.split(/\s+/).filter(Boolean).map((name) => ({ name, value: null }));
  const words = part.slice(0, colon).split(/\s+/).filter(Boolean);
  const name = words.pop() ?? "";
  return [...words.map((word) => ({ name: word, value: null })), { name, value: part.slice(colon + 1).trim() }];
}

function blocksIndex(directive: Directive): boolean {
  return directive.value === null && (directive.name === "noindex" || directive.name === "none");
}

function blocksSnippet(directive: Directive): boolean {
  if (directive.value === null) return directive.name === "nosnippet";
  return directive.name === "max-snippet" && /^[+]?0+$/.test(directive.value);
}

function apply(scope: string, directives: Directive[], out: DirectiveResult, tracked: Set<string>): void {
  const google = EVERYONE.has(scope) || scope === GOOGLE;
  const noindexApplies = google || tracked.has(scope);
  for (const directive of directives) {
    if (noindexApplies && blocksIndex(directive)) out.noindex = true;
    if (google && blocksSnippet(directive)) out.noSnippet = true;
  }
}

function metaDirectives(content: string): Directive[] {
  const out: Directive[] = [];
  for (const raw of content.toLowerCase().split(/[,;]/)) {
    const part = raw.trim();
    if (!part) continue;
    for (const directive of partDirectives(part)) {
      if (directive.value !== null && !VALUE_DIRECTIVES.has(directive.name)) continue;
      out.push(directive);
    }
  }
  return out;
}

function headerScopes(value: string): { scope: string; directives: Directive[] }[] {
  const out: { scope: string; directives: Directive[] }[] = [];
  let scope = "robots";
  for (const raw of value.toLowerCase().split(/[,;]/)) {
    let part = raw.trim();
    if (!part) continue;
    const colon = part.indexOf(":");
    if (colon !== -1) {
      const head = part.slice(0, colon).trim();
      if (!VALUE_DIRECTIVES.has(head.split(/\s+/).pop() ?? "")) {
        if (!AGENT_TOKEN.test(head)) continue;
        scope = head;
        part = part.slice(colon + 1).trim();
        if (!part) continue;
      }
    }
    out.push({ scope, directives: partDirectives(part) });
  }
  return out;
}

/**
 * What robots meta tags and `X-Robots-Tag` headers ask, most restrictive wins. `metas` are `<meta name content>`
 * pairs (any name; only `robots`, `googlebot`, and `trackedBots` are read). `trackedBots` are user-agent tokens whose
 * own scope counts for noindex, any case.
 */
export function readRobotsDirectives(input: {
  metas?: { name: string; content: string }[];
  headers?: (string | null | undefined)[];
  trackedBots?: readonly string[];
}): DirectiveResult {
  const tracked = new Set((input.trackedBots ?? []).map((bot) => bot.toLowerCase()));
  const out: DirectiveResult = { noindex: false, noSnippet: false };
  for (const meta of input.metas ?? []) {
    const scope = meta.name.trim().toLowerCase();
    if (!EVERYONE.has(scope) && scope !== GOOGLE && !tracked.has(scope)) continue;
    apply(scope, metaDirectives(meta.content), out, tracked);
  }
  for (const header of input.headers ?? []) {
    if (!header) continue;
    for (const group of headerScopes(header)) apply(group.scope, group.directives, out, tracked);
  }
  return out;
}

const NOSNIPPET_TAGS = new Set(["span", "div", "section"]);
const ATTR = "data-nosnippet";
const TAG_WALK_MAX = 2048;

function nameEndsAt(lower: string, at: number): boolean {
  const char = lower[at];
  return char === undefined || !/[a-z0-9_-]/.test(char);
}

/**
 * Quote state of the start tag opened at `lt`, carried between calls: many matches inside one long tag walk its
 * characters once in total, not once each.
 */
type QuoteWalk = { lt: number; pos: number; quote: string | null };

function inQuotedValue(lower: string, lt: number, at: number, walk: QuoteWalk): boolean {
  if (at - lt > TAG_WALK_MAX) return true;
  if (walk.lt !== lt || walk.pos > at) {
    walk.lt = lt;
    walk.pos = lt + 1;
    walk.quote = null;
  }
  for (let i = walk.pos; i < at; i += 1) {
    const char = lower[i];
    if (walk.quote) {
      if (char === walk.quote) walk.quote = null;
    } else if (char === '"' || char === "'") walk.quote = char;
  }
  walk.pos = at;
  return walk.quote !== null;
}

function nextOpen(lower: string, name: string, from: number): number {
  let at = lower.indexOf(`<${name}`, from);
  while (at !== -1 && !nameEndsAt(lower, at + name.length + 1)) at = lower.indexOf(`<${name}`, at + 1);
  return at;
}

function matchingClose(lower: string, name: string, from: number): number {
  const closer = `</${name}`;
  let depth = 1;
  let pos = from;
  let close = lower.indexOf(closer, pos);
  let open = nextOpen(lower, name, pos);
  while (close !== -1) {
    if (open !== -1 && open < close) {
      depth += 1;
      pos = open + name.length + 1;
      open = nextOpen(lower, name, pos);
      continue;
    }
    depth -= 1;
    if (depth === 0) return close;
    pos = close + closer.length;
    close = lower.indexOf(closer, pos);
    if (open !== -1 && open < pos) open = nextOpen(lower, name, pos);
  }
  return -1;
}

/** Inner markup of each outermost `<span|div|section data-nosnippet>` element. Linear; stops at one that never closes. */
export function nosnippetBlocks(html: string, lower: string = asciiLower(html)): string[] {
  const out: string[] = [];
  let covered = 0;
  let scanned = 0;
  let lastLt = -1;
  let lastGt = -1;
  const walk: QuoteWalk = { lt: -1, pos: 0, quote: null };
  let at = lower.indexOf(ATTR);
  while (at !== -1) {
    const gap = lower.slice(scanned, at);
    const ltIn = gap.lastIndexOf("<");
    const gtIn = gap.lastIndexOf(">");
    if (ltIn !== -1) lastLt = scanned + ltIn;
    if (gtIn !== -1) lastGt = scanned + gtIn;
    scanned = at;
    const after = lower[at + ATTR.length];
    const inTag =
      lastLt !== -1 &&
      lastLt >= covered &&
      lastGt < lastLt &&
      (after === undefined || /[\s=/>]/.test(after)) &&
      /\s/.test(lower[at - 1] ?? "") &&
      !inQuotedValue(lower, lastLt, at, walk);
    if (inTag) {
      let nameEnd = lastLt + 1;
      while (nameEnd < at && /[a-z0-9]/.test(lower[nameEnd]!)) nameEnd += 1;
      const name = lower.slice(lastLt + 1, nameEnd);
      const gt = lower.indexOf(">", at);
      if (gt === -1) break;
      if (NOSNIPPET_TAGS.has(name)) {
        const end = matchingClose(lower, name, gt + 1);
        if (end === -1) break;
        out.push(html.slice(gt + 1, end));
        covered = end;
        at = lower.indexOf(ATTR, end);
        continue;
      }
    }
    at = lower.indexOf(ATTR, at + ATTR.length);
  }
  return out;
}

const CHROME = ["nav", "header", "footer", "aside"];

function clean(text: string): string {
  return decodeEntities(stripTags(text)).replace(/\s+/g, " ").trim();
}

/** The page's main content: the first `<main>` or `<article>` with text, without nav, header, footer, or aside. */
function contentHtml(body: string): string {
  const lower = asciiLower(body);
  const regions = [...elements(body, ["main"], lower), ...elements(body, ["article"], lower)];
  for (const region of regions) {
    const sliced = stripElements(body.slice(region.start, region.end), CHROME);
    if (clean(sliced).length > 0) return sliced;
  }
  return stripElements(body, CHROME);
}

/** `name` attribute value of a start tag, as a whole attribute name (not `data-name`). */
function tagAttr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`(?<![\\w-])${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? decodeEntities(match[2] ?? match[3] ?? match[4] ?? "") : null;
}

export type QuoteSource = "meta robots" | "meta googlebot" | "X-Robots-Tag" | "data-nosnippet";

export type PageDirectives = {
  /** noindex or none, for everyone, googlebot, or a tracked bot's own scope. */
  noindex: boolean;
  /** The page asks Google not to quote it (nosnippet, max-snippet:0, or data-nosnippet over half the main text). */
  noSnippet: boolean;
  /** Where the quoting block came from, in a fixed order. Empty when `noSnippet` is false. */
  noSnippetSources: QuoteSource[];
  /** Share of the main text inside data-nosnippet, 0 to 1 at two decimals. Null when the page was cut or has no text. */
  nosnippetShare: number | null;
};

/** Robots directives from the page's meta tags and `X-Robots-Tag` header, plus data-nosnippet coverage. */
export function readPageDirectives(input: {
  html: string;
  xRobotsTag: string | null;
  truncated: boolean;
  trackedBots: readonly string[];
}): PageDirectives {
  const lower = asciiLower(input.html);
  const metas = startTags(input.html, "meta", lower).map((tag) => ({
    name: tagAttr(tag, "name") ?? "",
    content: tagAttr(tag, "content") ?? "",
  }));
  const trackedBots = input.trackedBots;
  const robotsMetas = metas.filter((meta) => EVERYONE.has(meta.name.trim().toLowerCase()));
  const googleMetas = metas.filter((meta) => meta.name.trim().toLowerCase() === GOOGLE);
  const fromRobots = readRobotsDirectives({ metas: robotsMetas, trackedBots });
  const fromGoogle = readRobotsDirectives({ metas: googleMetas, trackedBots });
  const fromAll = readRobotsDirectives({ metas, headers: [input.xRobotsTag], trackedBots });
  const fromHeader = readRobotsDirectives({ headers: [input.xRobotsTag], trackedBots });

  const body = stripComments(stripElements(input.html, ["script", "style", "noscript", "svg", "template"], lower));
  const content = contentHtml(body);
  const text = clean(content);
  let nosnippetShare: number | null = null;
  let markedHalf = false;
  if (!input.truncated && text.length > 0) {
    const marked = nosnippetBlocks(content).reduce((sum, block) => sum + clean(block).length, 0);
    markedHalf = marked * 2 >= text.length;
    nosnippetShare = Math.min(1, Math.round((marked / text.length) * 100) / 100);
  }

  const sources: QuoteSource[] = [];
  if (fromRobots.noSnippet) sources.push("meta robots");
  if (fromGoogle.noSnippet) sources.push("meta googlebot");
  if (fromHeader.noSnippet) sources.push("X-Robots-Tag");
  if (markedHalf) sources.push("data-nosnippet");

  return {
    noindex: fromAll.noindex,
    noSnippet: fromAll.noSnippet || markedHalf,
    noSnippetSources: sources,
    nosnippetShare,
  };
}
