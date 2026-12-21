import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(".");
const VERSION = "0.3.0";
const REMOTE_MCP_URL = "https://mcp.choseninai.com/mcp";
const MCP_ARGS = ["-y", "choseninai-audit", "mcp"];
const REPO_URL = "https://github.com/austinboth5/Choseninai-Audit";
const SKILL_DIRS = [
  "choseninai-audit",
  "ai-readiness-audit",
  "llms-txt-generator",
  "ai-crawler-access",
  "comparison-page-builder",
] as const;

function readJson(relativePath: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function parseSkillFrontmatter(markdown: string): { name: string; description: string } {
  expect(markdown.startsWith("---\n")).toBe(true);
  const end = markdown.indexOf("\n---\n", 4);
  expect(end).toBeGreaterThan(4);
  const yaml = markdown.slice(4, end);
  const name = yaml.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "";
  const description = yaml.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
  return { name, description };
}

function assertNoRecovo(relativePath: string): void {
  const text = fs.readFileSync(path.join(root, relativePath), "utf8");
  expect(text.toLowerCase()).not.toContain("recovo");
}

function assertMcpCommand(serialized: string): void {
  expect(serialized).toContain("choseninai-audit");
  expect(serialized).toContain('"mcp"');
  expect(serialized).not.toContain("--mcp");
}

describe("0.3.0 packaging metadata", () => {
  it("keeps server.json aligned with package.json 0.3.0 and the hosted remote", () => {
    const packageJson = readJson("package.json") as {
      name: string;
      version: string;
      mcpName?: string;
    };
    const serverJson = readJson("server.json") as {
      $schema?: string;
      name: string;
      version: string;
      description: string;
      packages?: Array<{
        identifier?: string;
        version?: string;
        transport?: { type?: string };
        packageArguments?: Array<{ type?: string; value?: string }>;
      }>;
      remotes?: Array<{ type?: string; url?: string }>;
      title?: string;
      websiteUrl?: string;
      icons?: Array<{ src?: string; mimeType?: string; sizes?: string[] }>;
    };

    // Display fields the registry and its directories show: a name, a homepage, and square PNG icons over HTTPS.
    expect(serverJson.title).toBe("Chosen in AI Audit");
    expect(serverJson.websiteUrl).toBe("https://choseninai.com/mcp");
    expect(serverJson.icons?.length).toBeGreaterThan(0);
    for (const icon of serverJson.icons ?? []) {
      expect(icon.src).toMatch(/^https:\/\/choseninai\.com\/icon-\d+\.png$/);
      expect(icon.src?.length).toBeLessThanOrEqual(255);
      expect(icon.mimeType).toBe("image/png");
      const px = icon.src?.match(/icon-(\d+)\.png$/)?.[1];
      expect(icon.sizes).toEqual([`${px}x${px}`]);
    }

    expect(packageJson.version).toBe(VERSION);
    expect(serverJson.version).toBe(VERSION);
    expect(serverJson.name).toBe(packageJson.mcpName);
    expect(serverJson.name).toBe("io.github.austinboth5/choseninai-audit");
    expect(serverJson.packages?.[0]?.identifier).toBe(packageJson.name);
    expect(serverJson.packages?.[0]?.version).toBe(VERSION);
    expect(serverJson.packages?.[0]?.transport?.type).toBe("stdio");
    expect(serverJson.description.length).toBeLessThanOrEqual(100);
    expect(serverJson.$schema).toBe(
      "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    );
    expect(serverJson.packages?.[0]?.packageArguments).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "positional", value: "mcp" })]),
    );
    expect(serverJson.remotes).toEqual([{ type: "streamable-http", url: REMOTE_MCP_URL }]);
    expect(JSON.stringify(serverJson)).not.toContain("--mcp");
  });

  it("keeps every version-pinned manifest and doc in sync at 0.3.0", () => {
    const packageLock = readJson("package-lock.json") as {
      version: string;
      packages?: Record<string, { version?: string }>;
    };
    const versionTs = fs.readFileSync(path.join(root, "src/version.ts"), "utf8");
    const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
    const claude = fs.readFileSync(path.join(root, "CLAUDE.md"), "utf8");
    const auditWorkflow = fs.readFileSync(path.join(root, ".github/workflows/audit.yml"), "utf8");

    expect(packageLock.version).toBe(VERSION);
    expect(packageLock.packages?.[""]?.version).toBe(VERSION);
    expect(versionTs).toContain(`export const VERSION = "${VERSION}"`);
    expect(readme).toContain(REMOTE_MCP_URL);
    expect(readme).toContain("austinboth5/Choseninai-Audit@v0.3.0");
    expect(readme).toContain("npx -y choseninai-audit mcp");
    expect(readme).toContain("codex mcp add choseninai-audit -- npx -y choseninai-audit mcp");
    expect(readme).toContain("npx choseninai-audit <domain>");
    expect(readme).toContain("npx skills add austinboth5/Choseninai-Audit");
    expect(readme).toContain("includeWafCheck");
    expect(claude).toContain("Current version: `0.3.0`");
    expect(claude).toContain(REMOTE_MCP_URL);
    expect(auditWorkflow).toContain("npx -y choseninai-audit@0.3.0");
    assertNoRecovo("README.md");
    assertNoRecovo("CLAUDE.md");
    assertNoRecovo("server.json");
  });

  it("ships five Agent Skills with valid frontmatter and no Recovo mentions", () => {
    for (const skill of SKILL_DIRS) {
      const relativePath = path.join("skills", skill, "SKILL.md");
      expect(fs.existsSync(path.join(root, relativePath))).toBe(true);
      const markdown = fs.readFileSync(path.join(root, relativePath), "utf8");
      const frontmatter = parseSkillFrontmatter(markdown);
      expect(frontmatter.name).toBe(skill);
      expect(frontmatter.description.length).toBeGreaterThan(0);
      expect(frontmatter.description.length).toBeLessThanOrEqual(1024);
      expect(frontmatter.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(frontmatter.name.length).toBeLessThanOrEqual(64);
      assertNoRecovo(relativePath);
    }

    const original = fs.readFileSync(path.join(root, "skills/choseninai-audit/SKILL.md"), "utf8");
    expect(original).toContain("npx -y choseninai-audit <domain> --json");
    expect(original).toContain("buyer_question_check");
  });

  it("parses plugin manifests and glama.json and keeps the MCP command in sync", () => {
    const claudePlugin = readJson(".claude-plugin/plugin.json") as {
      name: string;
      version: string;
      repository?: string;
      mcpServers?: Record<string, { command?: string; args?: string[] }>;
    };
    const marketplace = readJson(".claude-plugin/marketplace.json") as {
      name: string;
      version?: string;
      owner?: { name?: string };
      plugins?: Array<{ name?: string; source?: string }>;
    };
    const cursorPlugin = readJson(".cursor-plugin/plugin.json") as {
      name: string;
      version: string;
      repository?: string;
      skills?: string;
      mcpServers?: Record<string, { command?: string; args?: string[] }>;
    };
    const gemini = readJson("gemini-extension.json") as {
      name: string;
      version: string;
      mcpServers?: Record<string, { command?: string; args?: string[] }>;
    };
    const glama = readJson("glama.json") as {
      $schema?: string;
      maintainers?: string[];
    };

    expect(claudePlugin.name).toBe("choseninai-audit");
    expect(claudePlugin.version).toBe(VERSION);
    expect(claudePlugin.repository).toBe(REPO_URL);
    expect(claudePlugin.mcpServers?.["choseninai-audit"]?.command).toBe("npx");
    expect(claudePlugin.mcpServers?.["choseninai-audit"]?.args).toEqual(MCP_ARGS);

    expect(marketplace.name).toBe("choseninai-audit");
    expect(marketplace.version).toBe(VERSION);
    expect(marketplace.owner?.name).toBeTruthy();
    expect(marketplace.plugins?.[0]?.name).toBe("choseninai-audit");
    expect(marketplace.plugins?.[0]?.source).toBe("./");

    expect(cursorPlugin.name).toBe("choseninai-audit");
    expect(cursorPlugin.version).toBe(VERSION);
    expect(cursorPlugin.repository).toBe(REPO_URL);
    expect(cursorPlugin.skills).toBe("skills");
    expect(cursorPlugin.mcpServers?.["choseninai-audit"]?.command).toBe("npx");
    expect(cursorPlugin.mcpServers?.["choseninai-audit"]?.args).toEqual(MCP_ARGS);

    expect(gemini.name).toBe("choseninai-audit");
    expect(gemini.version).toBe(VERSION);
    expect(gemini.mcpServers?.["choseninai-audit"]?.command).toBe("npx");
    expect(gemini.mcpServers?.["choseninai-audit"]?.args).toEqual(MCP_ARGS);

    expect(glama.$schema).toBe("https://glama.ai/mcp/schemas/server.json");
    expect(glama.maintainers).toEqual(["austinboth5"]);

    for (const file of [
      ".claude-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
      "gemini-extension.json",
    ]) {
      assertMcpCommand(JSON.stringify(readJson(file)));
    }

    for (const file of [
      ".claude-plugin/plugin.json",
      ".claude-plugin/marketplace.json",
      ".cursor-plugin/plugin.json",
      "gemini-extension.json",
      "glama.json",
    ]) {
      expect(JSON.stringify(readJson(file))).not.toContain("--mcp");
      assertNoRecovo(file);
    }
  });

  it("keeps action.yml present and valid YAML", () => {
    const actionPath = path.join(root, "action.yml");
    expect(fs.existsSync(actionPath)).toBe(true);
    const parsed = JSON.parse(
      execFileSync(
        "python3",
        ["-c", "import json,yaml,sys; json.dump(yaml.safe_load(open(sys.argv[1])), sys.stdout)", actionPath],
        { encoding: "utf8" },
      ),
    ) as {
      name?: string;
      inputs?: Record<string, unknown>;
      runs?: { using?: string };
    };
    expect(parsed.name).toBe("choseninai-audit");
    expect(parsed.runs?.using).toBe("composite");
    expect(parsed.inputs).toEqual(
      expect.objectContaining({
        url: expect.any(Object),
        "min-score": expect.any(Object),
        "fail-on-blocking": expect.any(Object),
        "no-waf": expect.any(Object),
        timeout: expect.any(Object),
      }),
    );
    const actionText = fs.readFileSync(actionPath, "utf8");
    expect(actionText).toContain("npx -y choseninai-audit@0.3.0");
    expect(actionText).toContain("GITHUB_STEP_SUMMARY");
    expect(actionText).not.toContain("--mcp");
    assertNoRecovo("action.yml");
  });
});
