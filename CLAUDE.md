# choseninai-audit

Standalone public CLI, stdio MCP server, hosted Streamable HTTP MCP endpoint, agent skills, and editor plugins for Chosen in AI (`https://choseninai.com`). Package, binary, and skill names stay lowercase: `choseninai-audit`. The GitHub repo is `austinboth5/Choseninai-Audit`. Current version: `0.3.0`. Hosted remote MCP: `https://mcp.choseninai.com/mcp` (free, read-only, no API key or install).

## Architecture

- `src/cli.ts` — CLI entry (`choseninai-audit`, `audit`, `mcp`)
- `src/mcp.ts` — stdio MCP server (`audit_domain`, `check_robots_txt`, `check_schema`, `buyer_question_check`)
- Hosted remote Streamable HTTP MCP — `https://mcp.choseninai.com/mcp` for ChatGPT, Claude.ai, Perplexity, Cursor, Claude Code, and Windsurf. Free, read-only, no API key or install. Remote `audit_domain` takes `url` and defaults `includeWafCheck` to `false`; set `includeWafCheck: true` to opt in. Local stdio still takes `domain` and runs the WAF probe unless `includeWafCheck` is `false`.
- `server.json` — Official MCP Registry metadata (`io.github.austinboth5/choseninai-audit`); `packages` keep the npm stdio server (`npx -y choseninai-audit mcp`) and `remotes` advertise `{ "type": "streamable-http", "url": "https://mcp.choseninai.com/mcp" }`. Lives at repo root for `mcp-publisher` and is excluded from the npm tarball
- `package.json#mcpName` — must match `server.json#name` so the registry can verify npm ownership
- `src/net/` — URL normalization, SSRF IP blocking, DNS-checked fetch with manual redirects
- `src/parse/` — RFC 9309 robots.txt (linear-time path matcher), HTML/SSR/JSON-LD, scoped robots directives and `data-nosnippet` (`directives.ts`, linear-time `scan.ts`), llms.txt hygiene
- `src/audit/` — 14 AI bots plus Googlebot and Bingbot (`index` group), deterministic 0–100 score, P0/P1/P2 findings, optional same-site `page` audit
- `src/report/` — terminal, Markdown, JSON renderers
- `skills/choseninai-audit/SKILL.md` — original agent skill; keep this path intact for `choseninai.com/mcp` links
- `skills/ai-readiness-audit/`, `skills/llms-txt-generator/`, `skills/ai-crawler-access/`, `skills/comparison-page-builder/` — focused Agent Skills
- `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `.cursor-plugin/plugin.json`, `gemini-extension.json` — native plugin manifests; MCP command is `npx -y choseninai-audit mcp`
- `action.yml` and `.github/workflows/audit.yml` — composite GitHub Action and reusable CI workflow
- `glama.json` — Glama maintainer claim (`austinboth5`)
- `assets/hero.jpg` — README hero image
- `tests/` — offline Vitest suite with mocked HTTP (no live network)

Runtime dependencies are only `@modelcontextprotocol/sdk` and `zod`.

## Commands

```bash
npm test
npm run build
npm run typecheck
npm pack --dry-run
```

Node.js >= 20 is required. Start the local MCP server with `npx -y choseninai-audit mcp`. Connect hosted clients to `https://mcp.choseninai.com/mcp`. Audit a domain with `npx choseninai-audit <domain>`. Codex: `codex mcp add choseninai-audit -- npx -y choseninai-audit mcp`. Agent Skills: `npx skills add austinboth5/Choseninai-Audit`. GitHub Action: `austinboth5/Choseninai-Audit@v0.3.0`.

## Security rules

- Zero secrets, zero `.env`, zero telemetry, zero phone-home calls.
- Do not copy private code from `austinboth5/choseninai`.
- Only `http:` and `https:` URLs. Resolve DNS before every request and every redirect hop. Block private, loopback, link-local, CGNAT, multicast, unspecified, and cloud metadata addresses for IPv4, IPv6, and IPv4-mapped IPv6.
- Cap redirects at 5, timeout each request (default 8000ms), and cap response bodies at 2 MB.
- Tests must not make live network calls.

## Docs and review

- Ship user-facing docs in the same PR as the code change. Do not open a separate docs-only PR unless the change itself is docs-only.
- Every commit message and PR description must include: `Code written by Grok; checked by a second (zero-context) reviewer.`
- A second reviewer with zero prior context should be able to verify SSRF tests, scoring, CLI exit codes, and the README example from the repo alone.
