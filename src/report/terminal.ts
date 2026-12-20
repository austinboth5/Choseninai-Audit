import type { AuditResult, Finding } from "../audit/types.js";
import { CATEGORY_LABEL, type BotCategory } from "../audit/bots.js";
import { CTA_LINE, PACKAGE_NAME } from "../version.js";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const GREEN = "\x1b[32m";
const CYAN = "\x1b[36m";

function color(enabled: boolean, code: string, text: string): string {
  return enabled ? `${code}${text}${RESET}` : text;
}

function pad(label: string, width: number): string {
  return label + " ".repeat(Math.max(1, width - label.length));
}

function statusColor(enabled: boolean, status: string): string {
  if (status === "allowed") return color(enabled, GREEN, status);
  if (status === "partial") return color(enabled, YELLOW, status);
  return color(enabled, RED, status);
}

function renderFindings(findings: Finding[], severity: Finding["severity"], ansi: boolean): string[] {
  const group = findings.filter((item) => item.severity === severity);
  const lines = [color(ansi, BOLD, severity)];
  if (group.length === 0) {
    lines.push("  (none)");
    return lines;
  }
  for (const item of group) {
    lines.push(`  • ${item.title}`);
    lines.push(`    ${item.explanation}`);
    lines.push("    Fix:");
    for (const fixLine of item.fix.split("\n")) {
      lines.push(`      ${fixLine}`);
    }
  }
  return lines;
}

export function renderTerminal(
  result: AuditResult,
  options: { ansi?: boolean; quiet?: boolean; cta?: boolean } = {},
): string {
  const ansi = options.ansi ?? false;
  if (options.quiet) {
    const p1 = result.findings.filter((item) => item.severity === "P1 High").length;
    const p2 = result.findings.filter((item) => item.severity === "P2 Polish").length;
    return `${result.domain}  ${result.score}/100  P0:${result.p0Count} P1:${p1} P2:${p2}`;
  }

  const lines: string[] = [];
  lines.push(`${color(ansi, BOLD, PACKAGE_NAME)}  ${result.domain}`);
  lines.push(
    `${color(ansi, BOLD, "AI Search Readiness")}  ${color(ansi, CYAN, `${result.score}/100`)}`,
  );
  if (result.wafSkipped) {
    lines.push(color(ansi, DIM, "WAF check skipped; remaining 85 points rescaled to 100."));
  }
  lines.push("");
  const scores = [
    result.subscores.aiCrawlers,
    result.subscores.indexability,
    result.subscores.schema,
    result.subscores.llmsTxt,
    result.subscores.waf,
  ];
  for (const sub of scores) {
    const value = sub.skipped ? "skipped" : `${sub.score}/${sub.max}`;
    lines.push(`  ${pad(sub.label, 28)}${value}`);
  }

  const categories: BotCategory[] = ["search", "live", "training"];
  for (const category of categories) {
    lines.push("");
    const heading =
      category === "training"
        ? `${CATEGORY_LABEL[category]} (opt-out is informational)`
        : CATEGORY_LABEL[category];
    lines.push(color(ansi, BOLD, heading));
    for (const crawler of result.crawlers.filter((item) => item.category === category)) {
      const rule = crawler.matchedRule ?? "no matching rule (allowed)";
      lines.push(
        `  ${pad(crawler.token, 22)}${pad(statusColor(ansi, crawler.status), ansi ? 20 : 10)}  ${rule}`,
      );
    }
  }

  lines.push("");
  lines.push(...renderFindings(result.findings, "P0 Blocking", ansi));
  lines.push("");
  lines.push(...renderFindings(result.findings, "P1 High", ansi));
  lines.push("");
  lines.push(...renderFindings(result.findings, "P2 Polish", ansi));

  if (options.cta !== false) {
    lines.push("");
    lines.push(color(ansi, DIM, CTA_LINE));
  }

  return lines.join("\n");
}
