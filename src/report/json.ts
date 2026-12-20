import type { AuditResult } from "../audit/types.js";

export function renderJson(result: AuditResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}
