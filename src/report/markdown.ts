import type { AuditResult, Finding } from "../audit/types.js";
import { CATEGORY_LABEL, type BotCategory } from "../audit/bots.js";
import { CTA_LINE } from "../version.js";
import { scaleNote } from "./terminal.js";

function findingSection(findings: Finding[], severity: Finding["severity"]): string {
  const group = findings.filter((item) => item.severity === severity);
  const lines = [`## ${severity}`, ""];
  if (group.length === 0) {
    lines.push("_None._", "");
    return lines.join("\n");
  }
  for (const item of group) {
    lines.push(`### ${item.title}`, "", item.explanation, "", "```", item.fix, "```", "");
  }
  return lines.join("\n");
}

export function renderMarkdown(result: AuditResult, options: { cta?: boolean } = {}): string {
  const lines: string[] = [];
  lines.push(`# AI Search Readiness: ${result.domain}`, "");
  if (result.mode === "page") {
    lines.push(`**Page:** ${result.page.requested}`, "");
  }
  lines.push(`**Score:** ${result.score}/100`, "");
  if (result.scaledFrom !== null) {
    lines.push(`_${scaleNote(result)}_`, "");
  }
  lines.push("| Area | Score |", "| --- | ---: |");
  const subs = [
    result.subscores.aiCrawlers,
    result.subscores.indexability,
    result.subscores.schema,
    result.subscores.llmsTxt,
    result.subscores.waf,
  ];
  for (const sub of subs) {
    lines.push(`| ${sub.label} | ${sub.skipped ? "skipped" : `${sub.score}/${sub.max}`} |`);
  }
  lines.push(`| **Total** | **${result.score}/100** |`, "");

  const categories: BotCategory[] = ["search", "live", "training", "index"];
  for (const category of categories) {
    lines.push(`## ${CATEGORY_LABEL[category]}`, "");
    lines.push("| Bot | Status | Matched rule |", "| --- | --- | --- |");
    for (const crawler of result.crawlers.filter((item) => item.category === category)) {
      lines.push(
        `| ${crawler.token} | ${crawler.status} | ${crawler.matchedRule ?? "—"} |`,
      );
    }
    lines.push("");
  }

  lines.push(findingSection(result.findings, "P0 Blocking"));
  lines.push(findingSection(result.findings, "P1 High"));
  lines.push(findingSection(result.findings, "P2 Polish"));
  if (options.cta !== false) {
    lines.push("---", "", CTA_LINE, "");
  }
  return lines.join("\n");
}
