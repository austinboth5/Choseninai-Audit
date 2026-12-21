import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { isCliDirectRun, main, parseArgs } from "../src/cli.js";
import { renderMarkdown } from "../src/report/markdown.js";
import { renderTerminal } from "../src/report/terminal.js";
import { runAudit } from "../src/audit/run.js";
import { CTA_LINE } from "../src/version.js";
import { createFixtureDeps } from "./helpers.js";
import { healthySite } from "./fixtures/healthy-site.js";

describe("CLI parsing", () => {
  it("accepts a bare domain and the audit subcommand", () => {
    expect(parseArgs(["example.com"]).target).toBe("example.com");
    expect(parseArgs(["audit", "example.com"]).target).toBe("example.com");
    expect(parseArgs(["mcp"]).command).toBe("mcp");
  });

  it("parses flags", () => {
    const options = parseArgs(["example.com", "--json", "--no-waf", "--timeout", "1500", "--quiet"]);
    expect(options.json).toBe(true);
    expect(options.noWaf).toBe(true);
    expect(options.timeoutMs).toBe(1500);
    expect(options.quiet).toBe(true);
  });

  it("parses --page in both forms and refuses a missing value", () => {
    expect(parseArgs(["example.com", "--page", "/pricing"]).page).toBe("/pricing");
    expect(parseArgs(["example.com", "--page=/docs?x=1"]).page).toBe("/docs?x=1");
    expect(parseArgs(["example.com"]).page).toBeUndefined();
    expect(() => parseArgs(["example.com", "--page"])).toThrow(/--page requires/);
    expect(() => parseArgs(["example.com", "--page="])).toThrow(/--page requires/);
    expect(() => parseArgs(["example.com", "--page", "--json"])).toThrow(/--page requires/);
  });
});

describe("CLI --page", () => {
  it("audits one page, prints page mode, and exits 2 for a page on another host", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const site = { ...healthySite, routes: { ...healthySite.routes, "/pricing": healthySite.routes["/"]! } };
    await expect(main(["example.com", "--json", "--no-waf", "--page", "/pricing"], createFixtureDeps(site))).resolves.toBe(0);
    const printed = stdout.mock.calls.map((call) => String(call[0])).join("");
    expect(JSON.parse(printed)).toMatchObject({ mode: "page", page: { path: "/pricing" } });
    stdout.mockClear();
    await expect(main(["example.com", "--page", "https://other.example/x"], createFixtureDeps(site))).resolves.toBe(2);
    expect(stderr.mock.calls.map((call) => String(call[0])).join("")).toMatch(/same site/);
    await expect(main(["--help"])).resolves.toBe(0);
    expect(stdout.mock.calls.map((call) => String(call[0])).join("")).toContain("--page <path>");
    stdout.mockRestore();
    stderr.mockRestore();
  });
});

describe("CLI process", () => {
  it("prints help and version", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await expect(main(["--help"])).resolves.toBe(0);
    expect(stdout.mock.calls.map((call) => String(call[0])).join("")).toMatch(/Usage:/);
    stdout.mockClear();
    await expect(main(["--version"])).resolves.toBe(0);
    expect(stdout.mock.calls.map((call) => String(call[0])).join("")).toContain("0.3.0");
    stdout.mockRestore();
  });

  it("returns exit 0 for a healthy fixture and exit 1 when a P0 is present", async () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await expect(
      main(["example.com", "--json", "--no-waf"], createFixtureDeps(healthySite)),
    ).resolves.toBe(0);

    const blocked = {
      ...healthySite,
      routes: {
        ...healthySite.routes,
        "/robots.txt": {
          headers: { "content-type": "text/plain" },
          body: "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n",
        },
      },
    };
    await expect(
      main(["example.com", "--json", "--no-waf"], createFixtureDeps(blocked)),
    ).resolves.toBe(1);
    stdout.mockRestore();
  });

  it("treats an npx-style symlink as a direct CLI run", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "choseninai-audit-"));
    const target = path.resolve("src/cli.ts");
    const link = path.join(dir, "choseninai-audit");
    fs.symlinkSync(target, link);
    expect(isCliDirectRun(link, pathToFileURL(target).href)).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("exits 2 for loopback SSRF targets without making a public network call", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await expect(main(["http://127.0.0.1"])).resolves.toBe(2);
    expect(stderr.mock.calls.map((call) => String(call[0])).join("")).toMatch(/Blocked IP/);
    stderr.mockRestore();
  });
});

describe("reports", () => {
  it("includes the quiet CTA in human and markdown output", async () => {
    const result = await runAudit("example.com", { includeWafCheck: false }, createFixtureDeps(healthySite));
    const human = renderTerminal(result, { ansi: false, cta: true });
    const markdown = renderMarkdown(result);
    expect(human).toContain(CTA_LINE);
    expect(markdown).toContain(CTA_LINE);
    expect(renderTerminal(result, { quiet: true })).not.toContain(CTA_LINE);
    expect(renderMarkdown(result, { cta: false })).not.toContain(CTA_LINE);
  });
});
