export type LlmsTxtSignals = {
  present: boolean;
  soft404: boolean;
  status: number | null;
  bytes: number;
  wordCount: number;
  hasH1: boolean;
  hasBlockquote: boolean;
  sectionLinks: number;
  h1: string | null;
};

export function looksLikeHtml(contentType: string | null, body: string): boolean {
  const type = (contentType ?? "").toLowerCase();
  if (type.includes("text/html")) return true;
  const sample = body.slice(0, 2000).toLowerCase();
  return (
    sample.includes("<!doctype html") ||
    sample.includes("<html") ||
    sample.includes("<body")
  );
}

export function analyzeLlmsTxt(body: string): Omit<LlmsTxtSignals, "present" | "soft404" | "status" | "bytes"> {
  const lines = body.split(/\r\n|\n|\r/);
  const h1Line = lines.find((line) => /^#\s+\S/.test(line.trim()));
  const hasBlockquote = lines.some((line) => /^>\s+\S/.test(line.trim()));
  const sectionLinks = lines.filter((line) => /^\s*[-*]\s+\[[^\]]+\]\([^)]+\)/.test(line)).length;
  const words = body.trim() ? body.trim().split(/\s+/).filter(Boolean).length : 0;
  return {
    wordCount: words,
    hasH1: Boolean(h1Line),
    hasBlockquote,
    sectionLinks,
    h1: h1Line ? h1Line.replace(/^#\s+/, "").trim() : null,
  };
}
