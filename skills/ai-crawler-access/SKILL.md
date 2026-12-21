---
name: ai-crawler-access
description: Audit and fix robots.txt plus WAF or CDN rules for AI crawlers, with Search/RAG, Live user-fetch, and Training groups kept separate. Use when GPTBot, PerplexityBot, ClaudeBot, OAI-SearchBot, Claude-SearchBot, ChatGPT-User, or Claude-User may be blocked.
license: MIT
---

# AI crawler access

Separate citation access from training opt-outs. Blocking a search crawler is not the same as blocking a training crawler.

## Bot groups

Search / RAG (citations) — keep allowed if the site wants to be cited:

- `OAI-SearchBot`
- `Claude-SearchBot`
- `PerplexityBot`
- `Applebot`
- `Amazonbot`

Live user-fetch — these retrieve a page because a person asked, in the moment:

- `ChatGPT-User`
- `Claude-User`
- `Perplexity-User`

Training — an opt-out is informational and does not by itself decide citation access:

- `GPTBot`
- `ClaudeBot`
- `Google-Extended`
- `Applebot-Extended`
- `Meta-ExternalAgent`
- `CCBot`

Search bots AI answers depend on. These are not AI crawlers. But Google's AI Overviews and AI Mode are built from what Googlebot reads, and assistants that search the web lean on indexes such as Bing's. A block is `P0 Blocking`:

- `Googlebot`
- `Bingbot`

`ClaudeBot` is a training crawler. `Claude-SearchBot` and `Claude-User` are not. `GPTBot` is a training crawler. `OAI-SearchBot` and `ChatGPT-User` are not.

## Step 1 — Audit current access

```bash
npx choseninai-audit <domain> --json
```

Or call MCP `check_robots_txt` and `audit_domain`. Read per-bot `status`, `matchedRule`, and WAF probe results.

The WAF check is a UA-based probe, not IP-verified crawler traffic. A challenge page, 403, or CAPTCHA on a Search/RAG user-agent is a live-access failure even when `robots.txt` says Allow.

## Step 2 — Fix robots.txt

Edit the real `robots.txt` the site serves. RFC 9309 rules apply: a more specific `User-agent` group wins over `*`.

Allow citation and live-fetch bots explicitly when the wildcard is restrictive:

```
User-agent: OAI-SearchBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: Claude-User
Allow: /

User-agent: Perplexity-User
Allow: /
```

If the user wants a training opt-out, keep it on the training tokens only:

```
User-agent: GPTBot
Disallow: /

User-agent: CCBot
Disallow: /
```

Do not `Disallow: /` for `OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`, `Googlebot`, or `Bingbot` unless the user explicitly wants them blocked.

To check the rules for one page, add `--page /pricing` (CLI) or `page` (MCP). The audit then reads robots.txt for that path only.

Serve `robots.txt` as `text/plain`. An HTML soft-404 is not a valid robots file.

## Step 3 — Fix WAF / CDN rules

Inspect Cloudflare, Fastly, Akamai, nginx, or host firewall rules in the repo or in documented config.

- Allow verified search and user-fetch bots to reach public HTML, `robots.txt`, sitemaps, and `llms.txt`.
- Do not challenge those user-agents on marketing and docs routes.
- Keep bot-fight or "block AI scrapers" rules from covering Search/RAG and Live user-fetch tokens.
- Training blocks belong on training tokens, not on the citation group.

If WAF config is not in the repo, write the exact rule change the user should apply and do not pretend it is already deployed.

## Step 4 — Re-check

Re-run `npx choseninai-audit <domain>` after deploy. Confirm Search/RAG and Live user-fetch rows are `allowed` unless the user asked otherwise.

For unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list: https://choseninai.com
