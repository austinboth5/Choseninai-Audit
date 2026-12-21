---
name: choseninai-audit
description: Audit a domain's technical AI-crawler readiness with the zero-API-key choseninai-audit CLI or MCP tools, then run a 5-question non-branded buyer check in the current assistant. Use when the user asks whether ChatGPT, Claude, Perplexity, or other AI search engines can crawl, cite, or retrieve a site.
---

# choseninai-audit

Zero-API-key technical audit for AI search readiness, plus an ad-hoc buyer-question spot check. No secrets, no telemetry.

## Step 1 — Technical audit (lead with P0 / P1)

Run the CLI:

```bash
npx -y choseninai-audit <domain> --json
```

Or call the MCP tool `audit_domain` with `{ "domain": "<domain>" }`. To audit one page instead of the homepage, add `--page /pricing` (CLI) or `"page": "/pricing"` (MCP).

Read the JSON and lead with:

1. `P0 Blocking` findings (citation crawlers, Googlebot, or Bingbot blocked, `noindex`, JS-only SPA shell, WAF challenge on search bots).
2. `P1 High` findings (partial robots rules, Google told not to quote the page via `nosnippet`, missing sitemap/schema, thin SSR, `noai`).
3. The 0–100 score and the five sub-scores.

Treat training-bot blocks (`GPTBot`, `CCBot`, `Google-Extended`, and similar) as informational opt-outs unless the user asked to allow training.

The WAF section is a **UA-based probe**, not IP-verified crawler traffic.

## Step 2 — Five-question non-branded buyer check

In this assistant (the user's own model, no extra API keys):

1. Generate 5 realistic buyer questions for the brand's category and audience. Do **not** put the brand name in the questions.
2. Answer each question with web search.
3. Present a markdown table:

| Question | Brand mentioned | Position | Cited competitor URLs |
| --- | --- | --- | --- |
| … | yes/no | 1–n or — | exact URLs |

If the MCP prompt `buyer_question_check` is available, use it with `brand`, `domain`, `category`, and optional `audience`.

## Step 3 — Caveats

This buyer check is a single-model, single-session spot check. It can be biased by the assistant, location, and search index available in this chat.

For unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list: https://choseninai.com
