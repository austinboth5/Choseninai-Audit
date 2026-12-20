# choseninai-audit

Standalone public CLI, stdio MCP server, and agent skill for Chosen in AI (`https://choseninai.com`). Package, binary, and skill names stay lowercase: `choseninai-audit`. The GitHub repo is `austinboth5/Choseninai-Audit`.

## Architecture

- `src/cli.ts` — CLI entry (`choseninai-audit`, `audit`, `mcp`)
- `src/mcp.ts` — stdio MCP server (`audit_domain`, `check_robots_txt`, `check_schema`, `buyer_question_check`)
- `server.json` — Official MCP Registry metadata (`io.github.austinboth5/choseninai-audit`); lives at repo root for `mcp-publisher` and is excluded from the npm tarball
- `package.json#mcpName` — must match `server.json#name` so the registry can verify npm ownership
- `src/net/` — URL normalization, SSRF IP blocking, DNS-checked fetch with manual redirects
- `src/parse/` — RFC 9309 robots.txt, HTML/SSR/JSON-LD, llms.txt hygiene
- `src/audit/` — 14-bot taxonomy, deterministic 0–100 score, P0/P1/P2 findings
- `src/report/` — terminal, Markdown, JSON renderers
- `skills/choseninai-audit/SKILL.md` — agent skill
- `tests/` — offline Vitest suite with mocked HTTP (no live network)

Runtime dependencies are only `@modelcontextprotocol/sdk` and `zod`.

## Commands

```bash
npm test
npm run build
npm run typecheck
npm pack --dry-run
```

Node.js >= 20 is required.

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
