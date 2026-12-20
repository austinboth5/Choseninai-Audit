export type BotCategory = "search" | "live" | "training";

export type BotDefinition = {
  token: string;
  category: BotCategory;
  citationCritical: boolean;
};

export const AI_BOTS: readonly BotDefinition[] = [
  { token: "OAI-SearchBot", category: "search", citationCritical: true },
  { token: "Claude-SearchBot", category: "search", citationCritical: true },
  { token: "PerplexityBot", category: "search", citationCritical: true },
  { token: "Applebot", category: "search", citationCritical: false },
  { token: "Amazonbot", category: "search", citationCritical: false },
  { token: "ChatGPT-User", category: "live", citationCritical: false },
  { token: "Claude-User", category: "live", citationCritical: false },
  { token: "Perplexity-User", category: "live", citationCritical: false },
  { token: "GPTBot", category: "training", citationCritical: false },
  { token: "ClaudeBot", category: "training", citationCritical: false },
  { token: "Google-Extended", category: "training", citationCritical: false },
  { token: "Applebot-Extended", category: "training", citationCritical: false },
  { token: "Meta-ExternalAgent", category: "training", citationCritical: false },
  { token: "CCBot", category: "training", citationCritical: false },
];

export const CATEGORY_LABEL: Record<BotCategory, string> = {
  search: "Search / RAG (citations)",
  live: "Live user-fetch",
  training: "Training",
};

export const WAF_PROBE_BOTS = [
  "OAI-SearchBot",
  "GPTBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
] as const;

export const WAF_USER_AGENTS: Record<(typeof WAF_PROBE_BOTS)[number], string> = {
  "OAI-SearchBot":
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  GPTBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
  ClaudeBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +https://www.anthropic.com)",
  PerplexityBot:
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  "Google-Extended":
    "Mozilla/5.0 (compatible; Google-Extended)",
};

export const BASELINE_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
