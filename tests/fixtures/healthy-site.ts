import type { FixtureSite } from "../helpers.js";

export const HEALTHY_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>Northstar Analytics — product analytics for B2B SaaS</title>
    <meta name="description" content="Northstar Analytics helps B2B SaaS teams see activation, retention, and expansion in one workspace.">
    <meta name="robots" content="index,follow">
    <link rel="canonical" href="https://example.com/">
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            "name": "Northstar Analytics",
            "url": "https://example.com",
            "sameAs": [
              "https://www.linkedin.com/company/northstar-analytics",
              "https://x.com/northstar"
            ]
          },
          {
            "@type": "WebSite",
            "name": "Northstar Analytics",
            "url": "https://example.com/"
          },
          {
            "@type": "SoftwareApplication",
            "name": "Northstar Analytics",
            "applicationCategory": "BusinessApplication"
          }
        ]
      }
    </script>
  </head>
  <body>
    <h1>See activation and retention without a data team</h1>
    <p>Northstar Analytics is a product analytics workspace for B2B SaaS companies. Teams connect billing, product events, and CRM data, then track activation, retention, and expansion without waiting on a warehouse project.</p>
    <p>Use Northstar to find the onboarding steps that predict paid conversion, share a weekly retention review, and give customer success a single account timeline. The homepage is server-rendered so crawlers can read the product summary without executing JavaScript.</p>
    <p>Pricing starts with a free workspace for early-stage teams. Paid plans add warehouse sync, reverse ETL, and priority support. Public documentation covers event naming, identity resolution, and dashboard templates.</p>
    <p>Security-minded teams can keep raw event data in their own warehouse while Northstar stores only the aggregates needed for weekly reviews. The product is built for founders, product managers, and customer success leads who need a shared view of the funnel without hiring a dedicated analyst on day one.</p>
  </body>
</html>`;

export const HEALTHY_ROBOTS = `User-agent: *
Allow: /

User-agent: GPTBot
Disallow: /

User-agent: CCBot
Disallow: /

Sitemap: https://example.com/sitemap.xml
`;

export const HEALTHY_LLMS = `# Northstar Analytics

> Product analytics for B2B SaaS teams.

## Docs

- [Quickstart](https://example.com/docs)
- [Pricing](https://example.com/pricing)
`;

export const HEALTHY_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
</urlset>
`;

export const healthySite: FixtureSite = {
  host: "example.com",
  routes: {
    "/robots.txt": {
      headers: { "content-type": "text/plain" },
      body: HEALTHY_ROBOTS,
    },
    "/": {
      headers: { "content-type": "text/html; charset=utf-8" },
      body: HEALTHY_HTML,
    },
    "/sitemap.xml": {
      headers: { "content-type": "application/xml" },
      body: HEALTHY_SITEMAP,
    },
    "/llms.txt": {
      headers: { "content-type": "text/plain" },
      body: HEALTHY_LLMS,
    },
    "/llms-full.txt": {
      headers: { "content-type": "text/plain" },
      body: `${HEALTHY_LLMS}\n## Overview\n\nNorthstar Analytics publishes public product documentation for customers and language models.\n`,
    },
  },
};
