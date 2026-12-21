import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { inspectRobotsTxt, inspectSchema, runAudit } from "./audit/run.js";
import type { HttpDeps } from "./net/fetch.js";
import { defaultHttpDeps } from "./net/fetch.js";
import { MAX_PAGE_INPUT } from "./net/url.js";
import { PACKAGE_NAME, VERSION } from "./version.js";

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

export function buyerQuestionPrompt(args: {
  brand: string;
  domain: string;
  category: string;
  audience?: string;
}): string {
  const audience = args.audience?.trim() ? args.audience.trim() : "a typical buyer";
  return `You are helping evaluate AI search visibility for ${args.brand} (${args.domain}).

1. Call the audit_domain tool with domain="${args.domain}" and lead with any P0 Blocking or P1 High technical findings.
2. Generate 5 realistic non-branded buyer questions for category "${args.category}" and audience "${audience}". Do not put the brand name in the questions.
3. Answer those questions using web search in this assistant. For each question, record:
   - whether ${args.brand} is mentioned
   - the brand's position if mentioned
   - exact competitor URLs that were cited
4. Output a markdown scorecard table with columns: Question | Brand mentioned | Position | Cited competitor URLs.
5. Add this quiet boundary note: This is a single-model, single-session spot check and can be biased by the assistant you are using. For unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list, see https://choseninai.com.

Do not claim this spot check is an unbiased multi-engine benchmark.`;
}

export async function handleAuditDomain(
  args: { domain: string; page?: string; includeWafCheck?: boolean; timeoutMs?: number },
  deps: HttpDeps = defaultHttpDeps,
) {
  try {
    const result = await runAudit(
      args.domain,
      { includeWafCheck: args.includeWafCheck, timeoutMs: args.timeoutMs, page: args.page },
      deps,
    );
    return jsonResult(result);
  } catch (error) {
    return errorResult(error);
  }
}

export async function handleCheckRobotsTxt(
  args: { domain: string; timeoutMs?: number },
  deps: HttpDeps = defaultHttpDeps,
) {
  try {
    const result = await inspectRobotsTxt(args.domain, { timeoutMs: args.timeoutMs }, deps);
    return jsonResult(result);
  } catch (error) {
    return errorResult(error);
  }
}

export async function handleCheckSchema(
  args: { url: string; timeoutMs?: number },
  deps: HttpDeps = defaultHttpDeps,
) {
  try {
    const result = await inspectSchema(args.url, { timeoutMs: args.timeoutMs }, deps);
    return jsonResult(result);
  } catch (error) {
    return errorResult(error);
  }
}

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: PACKAGE_NAME,
    version: VERSION,
    websiteUrl: "https://choseninai.com",
  });

  server.registerTool(
    "audit_domain",
    {
      title: "Audit domain",
      description:
        "Run a zero-API-key technical audit of whether AI can get in, read, and quote a site. Checks robots.txt for 14 AI crawlers plus Googlebot and Bingbot, noindex, Google's nosnippet tags, text in plain HTML, schema, llms.txt, and sitemap. Pass page to audit one page (e.g. /pricing) instead of the homepage. Returns a deterministic 0-100 score, crawler taxonomy, and P0/P1/P2 findings.",
      inputSchema: {
        domain: z.string().describe("Domain or URL to audit, e.g. example.com"),
        page: z
          .string()
          .max(MAX_PAGE_INPUT)
          .optional()
          .describe(
            "Optional page on the same site to audit instead of the homepage: a path such as /pricing, or a full URL on the same host. robots.txt, llms.txt, and the sitemap are still checked for the site.",
          ),
        includeWafCheck: z
          .boolean()
          .optional()
          .describe("Set false to skip the UA-based WAF probe"),
        timeoutMs: z.number().int().positive().optional().describe("Per-request timeout in milliseconds"),
      },
    },
    async ({ domain, page, includeWafCheck, timeoutMs }) =>
      handleAuditDomain({ domain, page, includeWafCheck, timeoutMs }),
  );

  server.registerTool(
    "check_robots_txt",
    {
      title: "Check robots.txt",
      description:
        "Fetch and parse robots.txt per RFC 9309 and report allow/block/partial status for the 14 AI crawlers plus 2 search bots AI answers depend on (Googlebot, Bingbot).",
      inputSchema: {
        domain: z.string().describe("Domain or URL whose robots.txt should be checked"),
        timeoutMs: z.number().int().positive().optional(),
      },
    },
    async ({ domain, timeoutMs }) => handleCheckRobotsTxt({ domain, timeoutMs }),
  );

  server.registerTool(
    "check_schema",
    {
      title: "Check schema",
      description:
        "Fetch a URL and extract JSON-LD types, invalid blocks, entity schema, and sameAs links.",
      inputSchema: {
        url: z.string().describe("Page URL to inspect for JSON-LD"),
        timeoutMs: z.number().int().positive().optional(),
      },
    },
    async ({ url, timeoutMs }) => handleCheckSchema({ url, timeoutMs }),
  );

  server.registerPrompt(
    "buyer_question_check",
    {
      title: "Buyer question check",
      description:
        "Guide this assistant to audit a domain, run 5 non-branded buyer questions, and produce a citation scorecard.",
      argsSchema: {
        brand: z.string(),
        domain: z.string(),
        category: z.string(),
        audience: z.string().optional(),
      },
    },
    ({ brand, domain, category, audience }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: buyerQuestionPrompt({ brand, domain, category, audience }),
          },
        },
      ],
    }),
  );

  return server;
}

export async function startMcpServer(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    process.stdin.on("end", done);
    process.stdin.on("close", done);
  });
}
