export type RobotsRule = {
  type: "allow" | "disallow";
  pattern: string;
};

export type RobotsGroup = {
  agents: string[];
  rules: RobotsRule[];
};

export type ParsedRobots = {
  groups: RobotsGroup[];
  sitemaps: string[];
};

export type PathDecision = {
  allowed: boolean;
  matchedRule: string | null;
  group: "explicit" | "wildcard" | "none";
};

function stripComment(line: string): string {
  const hash = line.indexOf("#");
  return (hash === -1 ? line : line.slice(0, hash)).trim();
}

export function parseRobotsTxt(text: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let acceptingAgents = false;

  for (const rawLine of text.split(/\r\n|\n|\r/)) {
    const line = stripComment(rawLine);
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }

    if (key === "user-agent") {
      if (!current || !acceptingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
        acceptingAgents = true;
      }
      if (value) current.agents.push(value.toLowerCase());
      continue;
    }

    if (key === "allow" || key === "disallow") {
      if (!current) continue; // rules before any user-agent are ignored
      acceptingAgents = false;
      current.rules.push({ type: key, pattern: value });
    }
  }

  return { groups, sitemaps };
}

function decodeUnreserved(input: string): string {
  return input.replace(/(%[0-9A-Fa-f]{2})+/g, (encoded) => {
    try {
      const decoded = decodeURIComponent(encoded);
      // Keep reserved characters encoded.
      return decoded.replace(/[^A-Za-z0-9\-._~]/g, (ch) =>
        encodeURIComponent(ch),
      );
    } catch {
      return encoded;
    }
  });
}

function patternToRegex(pattern: string): RegExp {
  let source = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? "";
    if (ch === "*") {
      source += ".*";
    } else if (ch === "$" && i === pattern.length - 1) {
      source += "$";
    } else {
      source += ch.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  if (!pattern.endsWith("$")) {
    // Prefix match: remaining path octets are allowed.
  }
  return new RegExp(source);
}

function ruleMatches(pattern: string, path: string): boolean {
  if (pattern === "") return false; // empty Disallow means allow all; empty Allow is a no-op
  const normalizedPattern = decodeUnreserved(pattern);
  const normalizedPath = decodeUnreserved(path);
  return patternToRegex(normalizedPattern).test(normalizedPath);
}

function specificity(pattern: string): number {
  return Buffer.byteLength(pattern.replace(/\$$/, ""), "utf8");
}

function mergeGroups(groups: RobotsGroup[]): RobotsGroup {
  return {
    agents: groups.flatMap((group) => group.agents),
    rules: groups.flatMap((group) => group.rules),
  };
}

export function selectGroup(parsed: ParsedRobots, productToken: string): {
  group: RobotsGroup | null;
  kind: PathDecision["group"];
} {
  const token = productToken.toLowerCase();
  const explicit = parsed.groups.filter((group) => group.agents.includes(token));
  if (explicit.length > 0) {
    return { group: mergeGroups(explicit), kind: "explicit" };
  }
  const wildcard = parsed.groups.filter((group) => group.agents.includes("*"));
  if (wildcard.length > 0) {
    return { group: mergeGroups(wildcard), kind: "wildcard" };
  }
  return { group: null, kind: "none" };
}

export function evaluatePath(
  parsed: ParsedRobots,
  productToken: string,
  path: string,
): PathDecision {
  const { group, kind } = selectGroup(parsed, productToken);
  if (!group) {
    return { allowed: true, matchedRule: null, group: kind };
  }

  let best: { rule: RobotsRule; length: number } | null = null;
  for (const rule of group.rules) {
    if (rule.pattern === "" && rule.type === "disallow") {
      continue; // empty Disallow allows everything
    }
    if (!ruleMatches(rule.pattern, path)) continue;
    const length = specificity(rule.pattern);
    if (
      !best ||
      length > best.length ||
      (length === best.length && rule.type === "allow" && best.rule.type === "disallow")
    ) {
      best = { rule, length };
    }
  }

  if (!best) {
    return { allowed: true, matchedRule: null, group: kind };
  }

  const label = `${best.rule.type === "allow" ? "Allow" : "Disallow"}: ${best.rule.pattern}`;
  return {
    allowed: best.rule.type === "allow",
    matchedRule: label,
    group: kind,
  };
}

export type BotAccess = "allowed" | "blocked" | "partial";

const UTILITY_DISALLOW_PREFIXES = [
  "/wp-admin",
  "/admin",
  "/api",
  "/cgi-bin",
  "/cart",
  "/checkout",
  "/account",
  "/login",
  "/auth",
  "/search",
  "/private",
  "/internal",
  "/tmp",
  "/_next",
  "/wp-json",
];

export function isUtilityDisallow(pattern: string): boolean {
  const normalized = pattern.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized.includes("?")) return true;
  return UTILITY_DISALLOW_PREFIXES.some((prefix) => {
    return (
      normalized === prefix ||
      normalized === `${prefix}/` ||
      normalized === `${prefix}$` ||
      normalized === `${prefix}/$` ||
      normalized.startsWith(`${prefix}/`) ||
      normalized.startsWith(`${prefix}$`)
    );
  });
}

export function isSubstantiveDisallow(pattern: string): boolean {
  const normalized = pattern.trim();
  if (!normalized) return false;
  if (isUtilityDisallow(normalized)) return false;
  return true;
}

export function evaluateBotAccess(
  parsed: ParsedRobots,
  productToken: string,
): { status: BotAccess; matchedRule: string | null; group: PathDecision["group"] } {
  const home = evaluatePath(parsed, productToken, "/");
  const { group } = selectGroup(parsed, productToken);
  const substantive = group?.rules.find(
    (rule) => rule.type === "disallow" && isSubstantiveDisallow(rule.pattern),
  );

  if (!home.allowed) {
    return {
      status: "blocked",
      matchedRule: home.matchedRule,
      group: home.group,
    };
  }

  if (substantive) {
    return {
      status: "partial",
      matchedRule: home.matchedRule ?? `Disallow: ${substantive.pattern}`,
      group: home.group,
    };
  }

  return {
    status: "allowed",
    matchedRule: home.matchedRule,
    group: home.group,
  };
}
