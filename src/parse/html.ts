export type JsonLdBlock = {
  raw: string;
  valid: boolean;
  error?: string;
  nodes: Record<string, unknown>[];
};

export type HtmlSignals = {
  title: string | null;
  description: string | null;
  canonical: string | null;
  metaRobots: string | null;
  jsonLd: JsonLdBlock[];
  visibleText: string;
  wordCount: number;
  spaMarkers: string[];
};

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCharCode(parseInt(code, 16)),
    );
}

function attr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!match) return null;
  return decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
}

function findTags(html: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  return html.match(re) ?? [];
}

export function extractVisibleText(html: string): string {
  let text = html;
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ");
  text = text.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = decodeEntities(text);
  return text.replace(/\s+/g, " ").trim();
}

export function countWords(text: string): number {
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

export function flattenJsonLd(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => flattenJsonLd(item));
  }
  const record = asRecord(value);
  if (!record) return [];
  const nodes = [record];
  for (const [key, child] of Object.entries(record)) {
    if (key === "@context") continue;
    if (child && typeof child === "object") {
      nodes.push(...flattenJsonLd(child));
    }
  }
  return nodes;
}

export function jsonLdTypes(node: Record<string, unknown>): string[] {
  const raw = node["@type"];
  if (typeof raw === "string") return [raw];
  if (Array.isArray(raw)) return raw.filter((item): item is string => typeof item === "string");
  return [];
}

export function jsonLdSameAs(node: Record<string, unknown>): string[] {
  const raw = node.sameAs;
  if (typeof raw === "string") return [raw];
  if (Array.isArray(raw)) return raw.filter((item): item is string => typeof item === "string");
  return [];
}

export function extractJsonLd(html: string): JsonLdBlock[] {
  const blocks: JsonLdBlock[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const attrs = match[1] ?? "";
    const type = attr(`<script ${attrs}>`, "type") ?? "";
    if (!/^application\/ld\+json\b/i.test(type.trim())) continue;
    const raw = (match[2] ?? "").trim();
    try {
      const parsed = JSON.parse(raw) as unknown;
      blocks.push({ raw, valid: true, nodes: flattenJsonLd(parsed) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid JSON";
      blocks.push({ raw, valid: false, error: message, nodes: [] });
    }
  }
  return blocks;
}

function detectSpaMarkers(html: string, wordCount: number): string[] {
  const markers: string[] = [];
  const emptyRoots = [
    { id: "root", re: /<div\b[^>]*\bid\s*=\s*["']root["'][^>]*>\s*<\/div>/i },
    { id: "__next", re: /<div\b[^>]*\bid\s*=\s*["']__next["'][^>]*>\s*<\/div>/i },
    { id: "app", re: /<div\b[^>]*\bid\s*=\s*["']app["'][^>]*>\s*<\/div>/i },
  ];
  for (const root of emptyRoots) {
    if (root.re.test(html)) markers.push(`empty #${root.id} container`);
  }
  if (/enable javascript/i.test(html) || /you need to enable javascript/i.test(html)) {
    markers.push("enable JavaScript message");
  }
  if (wordCount < 40) {
    markers.push(`low visible word count (${wordCount})`);
  }
  return markers;
}

export function parseHtml(html: string): HtmlSignals {
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1] ?? "").replace(/\s+/g, " ").trim() : null;

  let description: string | null = null;
  let metaRobots: string | null = null;
  for (const tag of findTags(html, "meta")) {
    const name = (attr(tag, "name") ?? attr(tag, "property") ?? "").toLowerCase();
    const content = attr(tag, "content");
    if (name === "description" && content) description = content.trim();
    if (name === "robots" && content) metaRobots = content.trim();
  }

  let canonical: string | null = null;
  for (const tag of findTags(html, "link")) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase();
    if (rel.split(/\s+/).includes("canonical")) {
      canonical = attr(tag, "href");
    }
  }

  const visibleText = extractVisibleText(html);
  const wordCount = countWords(visibleText);

  return {
    title: title || null,
    description,
    canonical,
    metaRobots,
    jsonLd: extractJsonLd(html),
    visibleText,
    wordCount,
    spaMarkers: detectSpaMarkers(html, wordCount),
  };
}

export function robotsDirectives(value: string | null | undefined): string[] {
  if (!value) return [];
  const tokens: string[] = [];
  for (const part of value.split(/[,;]/)) {
    const trimmed = part.trim().toLowerCase();
    if (!trimmed) continue;
    tokens.push(trimmed);
    const colon = trimmed.indexOf(":");
    if (colon !== -1) {
      const directive = trimmed.slice(colon + 1).trim();
      if (directive) tokens.push(directive);
    }
  }
  return tokens;
}

export function hasNoindex(directives: string[]): boolean {
  return directives.some(
    (item) => item === "noindex" || item.startsWith("noindex") || item.endsWith(": noindex") || item.endsWith(":noindex"),
  );
}
