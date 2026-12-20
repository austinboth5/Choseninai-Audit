import { describe, expect, it } from "vitest";
import { buyerQuestionPrompt, createMcpServer } from "../src/mcp.js";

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
});
