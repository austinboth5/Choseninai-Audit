---
name: ai-readiness-audit
description: Run npx choseninai-audit or the audit_domain MCP tool, then open a pull request that fixes failed robots.txt, llms.txt, JSON-LD schema, and SSR gaps. Use when a coding agent should repair AI-crawler readiness in the current repository.
license: MIT
---

# AI readiness audit and fix PR

Run a zero-API-key technical audit, then land the failed checks as a focused pull request. No secrets, no telemetry.

## Step 1 — Audit the live site

Prefer the MCP tool when it is available:

- `audit_domain` with `{ "domain": "<domain>" }`
- `check_robots_txt` with `{ "domain": "<domain>" }`
- `check_schema` with `{ "url": "https://<domain>/" }`

Otherwise run the CLI:

```bash
npx choseninai-audit <domain> --json
```

Use `--no-waf` only when the user asked to skip the UA probe. Use `--timeout <ms>` when the site is slow.

Read the JSON and lead with:

1. `P0 Blocking` findings
2. `P1 High` findings
3. The 0–100 score and the five sub-scores

Treat training-bot blocks (`GPTBot`, `CCBot`, `Google-Extended`, and similar) as informational opt-outs unless the user asked to allow training.

## Step 2 — Map findings to repository files

Inspect the current repo. Typical fix targets:

| Finding area | What to change |
| --- | --- |
| `robots.txt` | Allow Googlebot, Bingbot, Search/RAG bots (`OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`) and Live user-fetch bots (`ChatGPT-User`, `Claude-User`, `Perplexity-User`) unless the user wants them blocked. Keep training opt-outs explicit. |
| `llms.txt` | Add or repair `/llms.txt` as Markdown with an H1, a blockquote summary, and section links. Reject HTML soft-404s. |
| JSON-LD | Add valid `Organization` / `WebSite` (and `Product` or `SoftwareApplication` when they apply) with `sameAs` URLs that already exist. |
| SSR / raw HTML | Server-render the homepage headline, summary, title, description, and canonical. Remove `noindex` unless the page must stay private. Remove `nosnippet`, `max-snippet:0`, and wide `data-nosnippet` parts unless hiding text from Google is intended. |

Do not invent product claims, prices, or `sameAs` profiles. Use facts already in the repo or on the live site.

## Step 3 — Open a pull request

1. Create a branch and apply the smallest diffs that clear the failed checks.
2. Re-run `npx choseninai-audit <domain> --json` against a preview URL when one exists. If only local files changed, explain which live checks still need a deploy.
3. Open a PR that lists each finding id, the file changed, and the expected score impact.
4. Do not merge unless the user asked.

## Caveats

The WAF section is a UA-based probe, not IP-verified crawler traffic. This skill repairs technical readiness in the current repo. It is not a multi-engine citation benchmark.

For unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list: https://choseninai.com
