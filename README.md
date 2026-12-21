# choseninai-audit

![Chosen in AI choseninai-audit hero: free MIT open-source CLI and MCP server for AI crawler readiness, with docs at choseninai.com/mcp](assets/hero.jpg)

Zero-API-key CLI, stdio MCP server, hosted Streamable HTTP MCP endpoint, and agent skills that audit whether AI search crawlers can fetch, read, and cite a public website. Built by [Chosen in AI](https://choseninai.com).

- Hosted remote MCP: [`https://mcp.choseninai.com/mcp`](https://mcp.choseninai.com/mcp) — free, read-only, no API key, no install
- No API keys, no `.env`, no telemetry, no phone-home calls
- SSRF-safe fetches: DNS is resolved before every request and every redirect hop
- Deterministic 0–100 AI Search Readiness score with P0 / P1 / P2 findings

## Example output

Captured from the same terminal renderer the CLI uses, against the offline `example.com` fixture in this repo (training bots opted out, search crawlers allowed). The live CLI refuses loopback fixture servers under its SSRF rules, so this example is produced from that fixture rather than a public crawl:

```
choseninai-audit  example.com
AI Search Readiness  100/100

  AI Crawlers                 30/30
  Indexability & Raw HTML/SSR 20/20
  Schema & Entity Anchoring   20/20
  llms.txt Hygiene            15/15
  WAF / Live Access           15/15

Search / RAG (citations)
  OAI-SearchBot         allowed     Allow: /
  Claude-SearchBot      allowed     Allow: /
  PerplexityBot         allowed     Allow: /
  Applebot              allowed     Allow: /
  Amazonbot             allowed     Allow: /

Live user-fetch
  ChatGPT-User          allowed     Allow: /
  Claude-User           allowed     Allow: /
  Perplexity-User       allowed     Allow: /

Training (opt-out is informational)
  GPTBot                blocked     Disallow: /
  ClaudeBot             allowed     Allow: /
  Google-Extended       allowed     Allow: /
  Applebot-Extended     allowed     Allow: /
  Meta-ExternalAgent    allowed     Allow: /
  CCBot                 blocked     Disallow: /

P0 Blocking
  (none)

P1 High
  (none)

P2 Polish
  • GPTBot training crawl is blocked (informational)
    Blocking GPTBot is an intentional training opt-out. It does not reduce the AI Search Readiness score.
    Fix:
      # Optional: keep training opt-out while allowing search/citation bots
      User-agent: GPTBot
      Disallow: /
      
      User-agent: OAI-SearchBot
      Allow: /
  • CCBot training crawl is blocked (informational)
    Blocking CCBot is an intentional training opt-out. It does not reduce the AI Search Readiness score.
    Fix:
      # Optional: keep training opt-out while allowing search/citation bots
      User-agent: CCBot
      Disallow: /
      
      User-agent: OAI-SearchBot
      Allow: /

Want unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list? https://choseninai.com
```

Blocking `GPTBot` or `CCBot` is reported as an informational training opt-out and leaves the Search Readiness score unchanged. Blocking `OAI-SearchBot`, `Claude-SearchBot`, or `PerplexityBot` is a **P0 Blocking** finding.

## CLI

```bash
npx choseninai-audit <domain>
npx choseninai-audit audit <domain>
```

Bare domains are normalized to `https://`.

| Flag | Purpose |
| --- | --- |
| `--json` | Machine-readable JSON. No ANSI, no CTA banner. |
| `--markdown` | Exportable Markdown report with score table, crawler tables, and fenced fix snippets. |
| `--timeout <ms>` | Per-request timeout. Default `8000`. |
| `--no-waf` | Skip the UA-based WAF probe. Remaining 85 points are rescaled to 100. |
| `--quiet` | Concise summary and exit code only. Omits the CTA. |
| `--version` | Print the package version. |
| `--help` | Show usage. |

Exit codes:

- `0` — no P0 blocking issues
- `1` — one or more P0 blocking issues
- `2` — usage, SSRF, or network error

`--json` prints the full audit object, including sub-scores, per-bot status, schema/`llms.txt` details, WAF probe results, and findings.

## Hosted remote MCP

The live Streamable HTTP endpoint is free, read-only, and needs no API key or local install:

```
https://mcp.choseninai.com/mcp
```

Use it for zero-install setup in ChatGPT, Claude.ai, Perplexity, Cursor, Claude Code, and Windsurf. Remote `audit_domain` defaults `includeWafCheck` to `false` (the remaining 85 points are rescaled to 100). Pass `includeWafCheck: true` to opt in to the UA-based WAF probe. Remote tools take `url` (a domain or page URL). Local stdio still takes `domain` for `audit_domain` / `check_robots_txt` and runs the WAF probe unless you set `includeWafCheck: false`.

**ChatGPT:** Plugins → + → Add custom MCP server. Paste `https://mcp.choseninai.com/mcp` and choose no authentication.

**Claude.ai:** Customize → Connectors → + Add → Add custom connector. Paste `https://mcp.choseninai.com/mcp`.

**Perplexity:** Plugins → Add custom → Add MCP connector → Remote. Enter a name and `https://mcp.choseninai.com/mcp`.

**Cursor** (`mcp.json`):

```json
{
  "mcpServers": {
    "choseninai-audit": {
      "url": "https://mcp.choseninai.com/mcp"
    }
  }
}
```

**Claude Code:**

```bash
claude mcp add --transport http choseninai-audit https://mcp.choseninai.com/mcp
```

**Windsurf** (`mcp_config.json`):

```json
{
  "mcpServers": {
    "choseninai-audit": {
      "serverUrl": "https://mcp.choseninai.com/mcp"
    }
  }
}
```

## Local MCP server

```bash
npx -y choseninai-audit mcp
```

Cursor (`mcp.json`):

```json
{
  "mcpServers": {
    "choseninai-audit": {
      "command": "npx",
      "args": ["-y", "choseninai-audit", "mcp"]
    }
  }
}
```

Claude Code:

```bash
claude mcp add choseninai-audit -- npx -y choseninai-audit mcp
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "choseninai-audit": {
      "command": "npx",
      "args": ["-y", "choseninai-audit", "mcp"]
    }
  }
}
```

Codex CLI:

```bash
codex mcp add choseninai-audit -- npx -y choseninai-audit mcp
```

Gemini CLI:

```bash
gemini mcp add choseninai-audit npx -y choseninai-audit mcp
```

Official MCP Registry metadata lives in [`server.json`](server.json). The npm package publishes `mcpName` so the registry can verify ownership. `server.json` lists both the npm stdio package (`npx -y choseninai-audit mcp`) and the hosted remote (`type: streamable-http`, `url: https://mcp.choseninai.com/mcp`). `server.json` stays at the repo root for `mcp-publisher` and is omitted from the npm tarball.

Local stdio tools (read-only, zero API keys):

- `audit_domain({ domain, includeWafCheck?, timeoutMs? })`
- `check_robots_txt({ domain, timeoutMs? })`
- `check_schema({ url, timeoutMs? })`

Hosted remote tools use `url` instead of `domain` for `audit_domain` and `check_robots_txt`.

Prompt:

- `buyer_question_check({ brand, domain, category, audience? })` — asks the current assistant to run `audit_domain`, generate 5 non-branded buyer questions, answer them with web search, and return a citation scorecard.

## Agent skills

Install every skill from this repository:

```bash
npx skills add austinboth5/Choseninai-Audit
```

| Skill | Path | Use when |
| --- | --- | --- |
| `choseninai-audit` | [`skills/choseninai-audit/SKILL.md`](skills/choseninai-audit/SKILL.md) | Audit a domain, then run a 5-question buyer check |
| `ai-readiness-audit` | [`skills/ai-readiness-audit/SKILL.md`](skills/ai-readiness-audit/SKILL.md) | Run the audit and open a PR that fixes failed checks |
| `llms-txt-generator` | [`skills/llms-txt-generator/SKILL.md`](skills/llms-txt-generator/SKILL.md) | Generate or repair `/llms.txt` from real routes |
| `ai-crawler-access` | [`skills/ai-crawler-access/SKILL.md`](skills/ai-crawler-access/SKILL.md) | Fix `robots.txt` and WAF/CDN rules for AI crawlers |
| `comparison-page-builder` | [`skills/comparison-page-builder/SKILL.md`](skills/comparison-page-builder/SKILL.md) | Build evidence-backed `/vs/` and buyer-question pages |

The original `choseninai-audit` skill path is unchanged so existing links from [choseninai.com/mcp](https://choseninai.com/mcp) keep working.

## Plugins

Claude Code marketplace:

```bash
claude plugin marketplace add austinboth5/Choseninai-Audit
claude plugin install choseninai-audit@choseninai-audit
```

Cursor plugin manifest: [`.cursor-plugin/plugin.json`](.cursor-plugin/plugin.json)

Gemini CLI extension:

```bash
gemini extensions install https://github.com/austinboth5/Choseninai-Audit
```

Each plugin starts the MCP server with `npx -y choseninai-audit mcp` and loads skills from `skills/`.

## GitHub Action

```yaml
name: AI visibility audit
on: pull_request
jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: austinboth5/Choseninai-Audit@v0.2.1
        with:
          url: https://example.com
          min-score: "70"
```

Reusable workflow: [`.github/workflows/audit.yml`](.github/workflows/audit.yml). Inputs: `url`, `min-score`, `fail-on-blocking`, `no-waf`, `timeout`. The job writes a Markdown report to `$GITHUB_STEP_SUMMARY`.

## What the score measures

| Area | Points | What is checked |
| --- | ---: | --- |
| AI Crawlers | 30 | RFC 9309 `robots.txt` for 14 bots in Search/RAG, Live user-fetch, and Training groups |
| Indexability & Raw HTML/SSR | 20 | Sitemap, robots meta / `X-Robots-Tag`, canonical, title, description, visible SSR word count |
| Schema & Entity Anchoring | 20 | JSON-LD validity, `@graph`, entity types, `sameAs` |
| `llms.txt` Hygiene | 15 | `/llms.txt` and `/llms-full.txt`, HTML soft-404 guard, Markdown structure |
| WAF / Live Access | 15 | UA-based probe of representative AI crawler User-Agents |

The WAF check compares User-Agent strings. It is **not** IP-verified crawler traffic.

## Security

- Only `http:` and `https:` URLs are fetched.
- Private, loopback, link-local, CGNAT, multicast, unspecified, and cloud metadata addresses are blocked for IPv4, IPv6, and IPv4-mapped IPv6, including raw IP literals.
- Redirects are followed manually, capped at 5 hops, and re-checked after DNS resolution.
- Each request times out (default 8000 ms) and response bodies are capped at 2 MB.
- The package does not read environment secrets and does not send analytics.

## When you need more

This tool checks technical AI-crawler readiness and runs an ad-hoc 5-question spot check in your own assistant with zero API keys. When you want unbiased multi-engine runs (ChatGPT, Claude, Perplexity, Google AI Overviews), full competitor citation-gap mapping, directory coverage, and a prioritized fix-it list, try [Chosen in AI](https://choseninai.com).

## License

MIT © 2026 Austin Both
