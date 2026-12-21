import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { AuditError } from "./errors.js";
import { runAudit } from "./audit/run.js";
import type { HttpDeps } from "./net/fetch.js";
import { startMcpServer } from "./mcp.js";
import { renderJson } from "./report/json.js";
import { renderMarkdown } from "./report/markdown.js";
import { renderTerminal } from "./report/terminal.js";
import { DEFAULT_TIMEOUT_MS, PACKAGE_NAME, VERSION } from "./version.js";

type CliOptions = {
  json: boolean;
  markdown: boolean;
  quiet: boolean;
  noWaf: boolean;
  timeoutMs: number;
  page?: string;
  help: boolean;
  version: boolean;
  command: "audit" | "mcp";
  target?: string;
};

function printHelp(): void {
  const text = `${PACKAGE_NAME} — zero-API-key AI crawler readiness audit

Usage:
  ${PACKAGE_NAME} <domain>
  ${PACKAGE_NAME} audit <domain>
  ${PACKAGE_NAME} <domain> --page /pricing
  ${PACKAGE_NAME} mcp

Flags:
  --json           Machine-readable JSON (no ANSI, no CTA)
  --markdown       Exportable Markdown report
  --page <path>    Audit one page on the same site instead of the homepage,
                   as a path (/pricing) or a full URL on the same host
  --timeout <ms>   Per-request timeout (default ${DEFAULT_TIMEOUT_MS})
  --no-waf         Skip the UA-based WAF probe
  --quiet          Concise summary + exit code only (no CTA)
  --version        Print version
  --help           Show this help

Exit codes:
  0  no P0 blocking issues
  1  one or more P0 blocking issues
  2  usage, SSRF, or network error
`;
  process.stdout.write(text);
}

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    json: false,
    markdown: false,
    quiet: false,
    noWaf: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
    version: false,
    command: "audit",
  };

  const args = [...argv];
  const positionals: string[] = [];

  while (args.length > 0) {
    const arg = args.shift();
    if (!arg) break;
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--version" || arg === "-v") options.version = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--markdown") options.markdown = true;
    else if (arg === "--quiet") options.quiet = true;
    else if (arg === "--no-waf") options.noWaf = true;
    else if (arg === "--page") {
      const value = args.shift();
      if (value === undefined || value === "" || value.startsWith("--")) {
        throw new AuditError("--page requires a path such as /pricing or a full URL on the same site.", 2);
      }
      options.page = value;
    } else if (arg.startsWith("--page=")) {
      const value = arg.slice("--page=".length);
      if (!value) {
        throw new AuditError("--page requires a path such as /pricing or a full URL on the same site.", 2);
      }
      options.page = value;
    } else if (arg === "--timeout") {
      const value = args.shift();
      const parsed = Number(value);
      if (!value || !Number.isFinite(parsed) || parsed <= 0) {
        throw new AuditError(" --timeout requires a positive number of milliseconds.".trim(), 2);
      }
      options.timeoutMs = parsed;
    } else if (arg.startsWith("--timeout=")) {
      const parsed = Number(arg.slice("--timeout=".length));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new AuditError("--timeout requires a positive number of milliseconds.", 2);
      }
      options.timeoutMs = parsed;
    } else if (arg.startsWith("-")) {
      throw new AuditError(`Unknown flag: ${arg}`, 2);
    } else {
      positionals.push(arg);
    }
  }

  if (positionals[0] === "mcp") {
    options.command = "mcp";
    if (positionals.length > 1) {
      throw new AuditError("mcp does not take a domain argument.", 2);
    }
    return options;
  }

  if (positionals[0] === "audit") {
    options.target = positionals[1];
    if (positionals.length > 2) {
      throw new AuditError("Too many arguments.", 2);
    }
  } else {
    options.target = positionals[0];
    if (positionals.length > 1) {
      throw new AuditError("Too many arguments. Use: choseninai-audit <domain>", 2);
    }
  }

  return options;
}

export async function main(argv = process.argv.slice(2), deps?: HttpDeps): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    return 2;
  }

  if (options.help) {
    printHelp();
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (options.command === "mcp") {
    await startMcpServer();
    return 0;
  }
  if (!options.target) {
    process.stderr.write("A domain is required. Run choseninai-audit --help.\n");
    return 2;
  }
  if (options.json && options.markdown) {
    process.stderr.write("Use either --json or --markdown, not both.\n");
    return 2;
  }

  try {
    const result = await runAudit(
      options.target,
      {
        timeoutMs: options.timeoutMs,
        includeWafCheck: !options.noWaf,
        page: options.page,
      },
      deps,
    );

    if (options.json) {
      process.stdout.write(renderJson(result));
    } else if (options.markdown) {
      process.stdout.write(renderMarkdown(result, { cta: !options.quiet }));
    } else {
      const ansi = Boolean(process.stdout.isTTY) && !options.quiet;
      process.stdout.write(
        `${renderTerminal(result, {
          ansi,
          quiet: options.quiet,
          cta: !options.quiet,
        })}\n`,
      );
    }

    return result.p0Count > 0 ? 1 : 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    return 2;
  }
}

export function isCliDirectRun(
  argv1 = process.argv[1],
  moduleUrl = import.meta.url,
): boolean {
  if (!argv1) return false;
  try {
    const resolvedArgv = fs.realpathSync(argv1);
    const resolvedSelf = fs.realpathSync(fileURLToPath(moduleUrl));
    if (resolvedArgv === resolvedSelf) return true;
  } catch {
    // Fall through to suffix checks when the path cannot be resolved.
  }
  return argv1.endsWith("cli.js") || argv1.endsWith("cli.ts") || argv1.endsWith(PACKAGE_NAME);
}

const isDirectRun = isCliDirectRun();

if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code;
      // MCP stdio must stay alive while stdin is open. Other commands can exit
      // as soon as the event loop drains.
      if (!process.argv.slice(2).includes("mcp")) {
        process.exit(code);
      }
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${message}\n`);
      process.exit(2);
    });
}
