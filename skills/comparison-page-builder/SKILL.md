---
name: comparison-page-builder
description: Build evidence-backed /vs/ comparison and buyer-question pages structured for AI citations, with JSON-LD, honest trade-offs, verifiable facts, and server-rendered HTML. Use when the user asks for a vs page, alternative page, or buyer-question page.
license: MIT
---

# Comparison page builder

Build `/vs/` and buyer-question pages that an AI answer can quote without guessing. Prefer facts that already exist in the repo, docs, or public pages.

## Step 1 — Gather verifiable facts

Collect, with sources:

- Product name, category, audience, and canonical URL
- Competitor names the user asked to compare
- Features, limits, platforms, and pricing **only** when a public page or repo file states them
- Existing Organization / Product JSON-LD and `sameAs` URLs

If a claim cannot be sourced, omit it or mark it unknown. Do not invent ratings, customer counts, or competitor weaknesses.

Optional technical check of the current site:

```bash
npx choseninai-audit <domain> --json
```

Or call MCP `audit_domain` and `check_schema`. Fix `noindex`, thin SSR, or missing entity schema before publishing a new comparison URL.

## Step 2 — Page structure

Use a stable path such as `/vs/<competitor>` or `/compare/<topic>`.

Each page should include, in server-rendered HTML:

1. An H1 that names the comparison (`Acme vs Contoso`)
2. A one-paragraph answer a buyer could quote
3. A comparison table with the same criteria on both sides
4. Honest trade-offs: where the other product is a better fit
5. A short FAQ of real buyer questions (implementation, pricing model, migration, security) with sourced answers
6. Links to the primary docs, pricing, and methodology pages

Write for a buyer who did not name the brand. Lead with the job to be done, then the comparison.

## Step 3 — Structured data

Add valid JSON-LD in the raw HTML:

- `WebPage` or `Article` for the comparison page
- `Organization` for the publisher, with real `sameAs` URLs
- `FAQPage` when the FAQ is visible on the page
- `Product` or `SoftwareApplication` when the page is about that entity

Keep JSON-LD aligned with visible copy. Do not mark up hidden claims.

## Step 4 — SSR and indexability

AI crawlers often skip JavaScript. The comparison table, trade-offs, and FAQ must appear in the first HTML response.

- Unique `<title>` and meta description
- Canonical URL
- No `noindex` on public comparison pages
- Internal links from docs, pricing, or the homepage

## Step 5 — Review

Re-read the page as a citation source. Every number and competitor claim needs a source or must be removed. Open a PR with the new route, JSON-LD, and SSR check notes. Do not merge unless the user asked.

For unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list: https://choseninai.com
