# choseninai-audit

![Chosen in AI choseninai-audit hero: free MIT open-source CLI and MCP server for AI crawler readiness, with docs at choseninai.com/mcp](assets/hero.jpg)

Zero-API-key CLI, stdio MCP server, hosted Streamable HTTP MCP endpoint, and agent skills that audit whether AI search crawlers can fetch, read, and quote a public website, or one page of it. Built by [Chosen in AI](https://choseninai.com).

- Hosted remote MCP: [`https://mcp.choseninai.com/mcp`](https://mcp.choseninai.com/mcp) — free, read-only, no API key, no install
- No API keys, no `.env`, no telemetry, no phone-home calls
- SSRF-safe fetches: DNS is resolved before every request and every redirect hop
- Deterministic 0–100 AI Search Readiness score with P0 / P1 / P2 findings
- Checks the 14 AI crawlers plus Googlebot and Bingbot, the search bots AI answers depend on
- Flags pages that tell Google not to quote them (`nosnippet`, `max-snippet:0`, `data-nosnippet`)
- Audit the whole site (homepage) or one page with `--page /pricing`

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

Search bots AI answers depend on
  Googlebot             allowed     Allow: /
  Bingbot               allowed     Allow: /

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

Googlebot and Bingbot are search bots, not AI crawlers, but AI answers depend on them. Google's AI Overviews and AI Mode are built from what Googlebot reads, and assistants that search the web lean on indexes such as Bing's. Blocking either one is a **P0 Blocking** finding. Blocking other public paths for them is **P1 High**. They are not part of the WAF probe.

## CLI

```bash
npx choseninai-audit <domain>
npx choseninai-audit audit <domain>
npx choseninai-audit <domain> --page /pricing
```

Bare domains are normalized to `https://`.

| Flag | Purpose |
| --- | --- |
| `--json` | Machine-readable JSON. No ANSI, no CTA banner. |
| `--markdown` | Exportable Markdown report with score table, crawler tables, and fenced fix snippets. |
| `--page <path-or-url>` | Audit one page on the same site instead of the homepage. A path such as `/pricing` or a full URL on the same host. See [Audit one page](#audit-one-page). |
| `--timeout <ms>` | Per-request timeout. Default `8000`. |
| `--no-waf` | Skip the UA-based WAF probe. The remaining points (85 for a site audit) are rescaled to 100. |
| `--quiet` | Concise summary and exit code only. Omits the CTA. |
| `--version` | Print the package version. |
| `--help` | Show usage. |

Exit codes:

- `0` — no P0 blocking issues
- `1` — one or more P0 blocking issues
- `2` — usage, SSRF, or network error

`--json` prints the full audit object, including sub-scores, per-bot status, schema/`llms.txt` details, WAF probe results, and findings. It also has `mode` (`site` or `page`), `page` (the URL that was read, its final URL, status, path, and `truncated`), `indexability.noindex`, `indexability.noSnippet`, `indexability.noSnippetSources`, `indexability.nosnippetShare`, and `schema.entityChecksSkipped`.

## Audit one page

By default the audit reads the homepage. Pass `--page` (CLI) or `page` (MCP) to read one page instead:

```bash
npx choseninai-audit example.com --page /pricing
npx choseninai-audit example.com --page "https://example.com/pricing?plan=team"
```

- `robots.txt`, `llms.txt`, and the sitemap are still checked for the whole site.
- robots.txt rules are read for that page's path, so `Disallow: /pricing` shows the bots as blocked "for this page".
- noindex, the Google quote tags, title, description, canonical, plain-HTML text, JSON-LD, and the WAF probe use the page.
- Organization, WebSite, and `sameAs` are homepage checks. A page audit skips them, scores schema out of 6, and rescales the total to 100.
- The page must be on the same site: same scheme, host, and port. A path must start with `/`. Up to 2,048 characters, with no control characters or backslashes. The `#fragment` is dropped. Anything else is refused before any request is made.
- A page that returns 404 or 410 is an error, not a score.
- `--page /` runs a normal site audit.

## Google quote tags

A page can be indexed but still tell Google not to quote it. The audit reports a **P1 High** `nosnippet` finding when it finds:

- `nosnippet` or `max-snippet:0` in a `robots` or `googlebot` meta tag, or in the `X-Robots-Tag` header (unscoped or `googlebot:`)
- `data-nosnippet` on `span`, `div`, or `section` parts that hold at least half of the page's main text

The finding names where the tag was found. Only Google says it follows these tags, so the finding is about Google search, AI Overviews, and AI Mode. A page that is also noindex reports only the noindex.

Directives are read as whole words: `noindexer` is not `noindex`, and `max-image-preview:none` is not `none`. `none` counts as noindex. A meta tag or header scoped to another bot is ignored, except that a scope for one of the tracked crawlers (an AI crawler, Googlebot, or Bingbot) still counts for noindex. If the page was cut at the 2 MB size cap, `data-nosnippet` is not judged (`nosnippetShare` is `null`), but head tags still are.

## Hosted remote MCP

The live Streamable HTTP endpoint is free, read-only, and needs no API key or local install:

```
https://mcp.choseninai.com/mcp
```

Use it for zero-install setup in ChatGPT, Claude.ai, Perplexity, Cursor, Claude Code, and Windsurf. Remote `audit_domain` defaults `includeWafCheck` to `false` (the remaining points are rescaled to 100). Both local and remote `audit_domain` take an optional `page`. Pass `includeWafCheck: true` to opt in to the UA-based WAF probe. Remote tools take `url` (a domain or page URL). Local stdio still takes `domain` for `audit_domain` / `check_robots_txt` and runs the WAF probe unless you set `includeWafCheck: false`.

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

- `audit_domain({ domain, page?, includeWafCheck?, timeoutMs? })`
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
      - uses: austinboth5/Choseninai-Audit@v0.3.0
        with:
          url: https://example.com
          min-score: "70"
```

Reusable workflow: [`.github/workflows/audit.yml`](.github/workflows/audit.yml). Inputs: `url`, `min-score`, `fail-on-blocking`, `no-waf`, `timeout`. The job writes a Markdown report to `$GITHUB_STEP_SUMMARY`.

## What the score measures

| Area | Points | What is checked |
| --- | ---: | --- |
| AI Crawlers | 30 | RFC 9309 `robots.txt` for 14 AI bots in Search/RAG, Live user-fetch, and Training groups, plus Googlebot and Bingbot |
| Indexability & Raw HTML/SSR | 20 | Sitemap, noindex, Google quote tags, canonical, title, description, visible SSR word count |
| Schema & Entity Anchoring | 20 (6 on a page audit) | JSON-LD validity, `@graph`, entity types, `sameAs` |
| `llms.txt` Hygiene | 15 | `/llms.txt` and `/llms-full.txt`, HTML soft-404 guard, Markdown structure |
| WAF / Live Access | 15 | UA-based probe of representative AI crawler User-Agents |

Points inside each area:

| Area | Points |
| --- | --- |
| AI Crawlers (30) | Googlebot and Bingbot 4 each; OAI-SearchBot, Claude-SearchBot, PerplexityBot 3 each; Applebot and Amazonbot 2 each; ChatGPT-User, Claude-User, Perplexity-User 3 each. A partial bot gets half. Training bots are worth 0. |
| Indexability (20) | Sitemap directive 1, sitemap.xml 3, indexable (no noindex) 4, quotable by Google 2, canonical 1, title 2, description 2, text in plain HTML up to 5 |
| Schema (20) | Valid JSON-LD 4, entity type 6, WebSite 3, `sameAs` 5, FAQ/Product/SoftwareApplication/Article 2. A page audit keeps only valid JSON-LD 4 and the useful type 2. |
| `llms.txt` (15) | `/llms.txt` and `/llms-full.txt` checks |
| WAF (15) | Baseline 3, five AI User-Agents 2 each, no challenge signatures 2 |

When the WAF probe is skipped or a page audit drops the homepage-only schema checks, the remaining points are rescaled to 100 and `scaledFrom` says from how many.

The WAF check compares User-Agent strings. It is **not** IP-verified crawler traffic.

## Security

- Only `http:` and `https:` URLs are fetched.
- Private, loopback, link-local, CGNAT, multicast, unspecified, and cloud metadata addresses are blocked for IPv4, IPv6, and IPv4-mapped IPv6, including raw IP literals.
- Redirects are followed manually, capped at 5 hops, and re-checked after DNS resolution.
- Each request times out (default 8000 ms) and response bodies are capped at 2 MB. A longer body is cut at the cap and marked `truncated`.
- The `page` input follows every rule above and must stay on the audited site (same scheme, host, and port). It is checked before any request.
- robots.txt patterns and `data-nosnippet` are matched with linear-time scans, not regular expressions, so a hostile robots.txt or page can't lock up the CPU.
- The package does not read environment secrets and does not send analytics.

## When you need more

This tool checks technical AI-crawler readiness and runs an ad-hoc 5-question spot check in your own assistant with zero API keys. When you want unbiased multi-engine runs (ChatGPT, Claude, Perplexity, Google AI Overviews), full competitor citation-gap mapping, directory coverage, and a prioritized fix-it list, try [Chosen in AI](https://choseninai.com).

## License

MIT © 2026 Austin Both
