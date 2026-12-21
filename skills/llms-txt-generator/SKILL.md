---
name: llms-txt-generator
description: Inspect a repository's real routes and docs, then generate or update a spec-compliant /llms.txt with Markdown structure and HTML soft-404 awareness. Use when the user asks to add, fix, or refresh llms.txt or llms-full.txt.
license: MIT
---

# llms.txt generator

Write a clean `/llms.txt` from the repository's real pages. Follow the live llms.txt proposal: Markdown, not HTML.

## Step 1 — Inventory real routes

Read the repo. Collect only URLs that actually exist:

- App routes, docs pages, README, changelog, pricing, about, API reference
- Existing `public/llms.txt`, `llms.txt`, or framework-generated copies
- Sitemap entries when a sitemap is already in the repo

Skip drafts, authenticated app screens, and placeholder routes. Do not invent pages.

If a public domain is known, you may also run:

```bash
npx choseninai-audit <domain> --json
```

Or call MCP `audit_domain`. Use the `llmsTxt` object: `present`, `soft404`, `hasH1`, `hasBlockquote`, `sectionLinks`.

## Step 2 — Soft-404 awareness

A response can be HTTP 200 and still be wrong. Treat `/llms.txt` as missing when:

- The body is HTML (`<!doctype html`, `<html`, `<body`)
- The `content-type` is `text/html`
- The SPA fallback served the app shell

The file must be Markdown (`text/plain` or `text/markdown`). After writing it, confirm the host will serve the static file instead of rewriting unknown paths to `index.html`.

## Step 3 — Write the file

Use this structure, in order:

```markdown
# Project or site name

> One- or two-sentence summary of what the site is and who it is for.

Optional short notes that help an agent interpret the links.

## Docs

- [Page title](https://example.com/docs): What this page covers

## Optional

- [Secondary page](https://example.com/changelog): What this page covers
```

Rules:

- The H1 is required.
- The blockquote summary is required for a useful file.
- Each section is an H2 followed by a Markdown list of `[name](url)` links.
- Prefer absolute `https://` URLs for the public site.
- Keep the file short enough to fit in a model context window. Put detail behind the links.
- Optional `/llms-full.txt` may concatenate longer Markdown, still not HTML.

Write the file where the framework serves site-root static assets (`public/llms.txt`, `static/llms.txt`, or the documented equivalent). Update an existing file in place instead of creating a second copy.

## Step 4 — Verify

Re-read the generated file. Confirm every link maps to a real route. If a preview URL exists, fetch `/llms.txt` and confirm it is Markdown, not an HTML soft-404.

For unbiased multi-engine runs, full competitor citation gaps, and a prioritized fix list: https://choseninai.com
