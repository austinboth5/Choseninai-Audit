import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type PackageJson = {
  name: string;
  version: string;
  mcpName?: string;
  files?: string[];
  repository?: { url?: string };
};

type ServerJson = {
  $schema?: string;
  name: string;
  version: string;
  description: string;
  repository?: { url?: string; source?: string };
  packages?: Array<{
    registryType?: string;
    identifier?: string;
    version?: string;
    transport?: { type?: string };
    packageArguments?: Array<{ type?: string; value?: string }>;
  }>;
  remotes?: Array<{ type?: string; url?: string }>;
};

const root = path.resolve(".");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as PackageJson;
const serverJson = JSON.parse(fs.readFileSync(path.join(root, "server.json"), "utf8")) as ServerJson;

describe("MCP Registry metadata", () => {
  it("keeps server.json aligned with package.json for Official MCP Registry publishing", () => {
    expect(serverJson.name).toBe(packageJson.mcpName);
    expect(serverJson.version).toBe(packageJson.version);
    expect(serverJson.packages?.[0]?.identifier).toBe(packageJson.name);
    expect(serverJson.packages?.[0]?.version).toBe(packageJson.version);
    expect(serverJson.description.length).toBeLessThanOrEqual(100);
    expect(serverJson.repository?.url).toBe("https://github.com/austinboth5/Choseninai-Audit");
    expect(serverJson.repository?.source).toBe("github");
    expect(serverJson.packages?.[0]?.registryType).toBe("npm");
    expect(serverJson.packages?.[0]?.transport?.type).toBe("stdio");
    expect(serverJson.packages?.[0]?.packageArguments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "positional",
          value: "mcp",
        }),
      ]),
    );
    expect(serverJson.remotes).toEqual([
      {
        type: "streamable-http",
        url: "https://mcp.choseninai.com/mcp",
      },
    ]);
  });

  it("keeps server.json at the repo root for mcp-publisher and out of the npm tarball", () => {
    expect(packageJson.files).toEqual(["dist", "skills", "assets", "README.md", "LICENSE"]);
    expect(packageJson.files).not.toContain("server.json");
    expect(packageJson.mcpName).toBe("io.github.austinboth5/choseninai-audit");
  });
});
