import { describe, expect, it, vi } from "vitest";
import {
  buyerQuestionPrompt,
  createMcpServer,
  handleAuditDomain,
  handleCheckRobotsTxt,
  handleCheckSchema,
} from "../src/mcp.js";
import { createFixtureDeps } from "./helpers.js";
import { healthySite } from "./fixtures/healthy-site.js";

describe("MCP server", () => {
  it("registers the stdio server factory", () => {
    const server = createMcpServer();
    expect(server).toBeTruthy();
  });

  it("builds a buyer_question_check prompt with the quiet boundary note", () => {
    const text = buyerQuestionPrompt({
      brand: "Northstar",
      domain: "example.com",
      category: "product analytics",
      audience: "B2B SaaS founders",
    });
    expect(text).toContain("audit_domain");
    expect(text).toContain("5 realistic non-branded buyer questions");
    expect(text).toContain("https://choseninai.com");
    expect(text).toContain("B2B SaaS founders");
  });

  it("runs all three tool handlers without writing to stdout", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const deps = createFixtureDeps(healthySite);

    const audit = await handleAuditDomain({ domain: "example.com", includeWafCheck: false }, deps);
    const robots = await handleCheckRobotsTxt({ domain: "example.com" }, deps);
    const schema = await handleCheckSchema({ url: "https://example.com/" }, deps);

    expect("isError" in audit).toBe(false);
    expect("isError" in robots).toBe(false);
    expect("isError" in schema).toBe(false);
    expect(audit.content[0]?.text).toContain("Northstar Analytics");
    expect(robots.content[0]?.text).toContain("OAI-SearchBot");
    expect(schema.content[0]?.text).toContain("Organization");
    expect(stdout).not.toHaveBeenCalled();
    stdout.mockRestore();
  });

  it("checks robots.txt even when the homepage route is missing", async () => {
    const deps = createFixtureDeps({
      host: "example.com",
      routes: {
        "/robots.txt": {
          headers: { "content-type": "text/plain" },
          body: "User-agent: *\nAllow: /\n",
        },
      },
    });
    const robots = await handleCheckRobotsTxt({ domain: "example.com" }, deps);
    expect("isError" in robots).toBe(false);
    expect(robots.content[0]?.text).toContain('"reachable": true');
  });
});
