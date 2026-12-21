/**
 * Linear-time HTML scanning for the audited page. The page comes from a site we don't control, up to the body size
 * cap, so these helpers never use a lazy or backtracking pattern: each gives up at the first opener that has no
 * closer, since none after it can close either.
 */

/** Lowercases A-Z only, so every index still lines up with the original string. */
export function asciiLower(text: string): string {
  return text.replace(/[A-Z]+/g, (run) => run.toLowerCase());
}

function nameEnds(text: string, at: number): boolean {
  const char = text[at];
  return char === undefined || !/[A-Za-z0-9_]/.test(char);
}

function nextOpener(lower: string, name: string, from: number): number {
  const needle = `<${name}`;
  let at = lower.indexOf(needle, from);
  while (at !== -1 && !nameEnds(lower, at + needle.length)) at = lower.indexOf(needle, at + 1);
  return at;
}

/** Removes `<!-- ... -->` comments. An opener with no closer is left in place. */
export function stripComments(html: string): string {
  const parts: string[] = [];
  let pos = 0;
  while (true) {
    const open = html.indexOf("<!--", pos);
    if (open === -1) break;
    const close = html.indexOf("-->", open + 4);
    if (close === -1) break;
    parts.push(html.slice(pos, open), " ");
    pos = close + 3;
  }
  parts.push(html.slice(pos));
  return parts.join("");
}

/** Replaces every `<...>` with a space. A `<` with no `>` after it stays as text. */
export function stripTags(text: string): string {
  const parts: string[] = [];
  let pos = 0;
  while (true) {
    const lt = text.indexOf("<", pos);
    if (lt === -1) break;
    const gt = text.indexOf(">", lt + 1);
    if (gt === -1) break;
    parts.push(text.slice(pos, lt), " ");
    pos = gt + 1;
  }
  parts.push(text.slice(pos));
  return parts.join("");
}

/** Each `<name ...>` start tag as written. */
export function startTags(html: string, name: string, lower: string = asciiLower(html)): string[] {
  const out: string[] = [];
  let pos = 0;
  while (true) {
    const at = nextOpener(lower, name, pos);
    if (at === -1) break;
    const gt = lower.indexOf(">", at + name.length + 1);
    if (gt === -1) break;
    out.push(html.slice(at, gt + 1));
    pos = gt + 1;
  }
  return out;
}

export type Element = { name: string; start: number; end: number };

/** `<name ...>...</name>` elements for any of `names`, in document order, each closed by the first `</name>` after it. */
export function elements(html: string, names: string[], lower: string = asciiLower(html)): Element[] {
  const out: Element[] = [];
  const next = new Map<string, number>();
  const live = new Set(names);
  let pos = 0;
  while (live.size) {
    let best = -1;
    let bestName = "";
    for (const name of live) {
      let at = next.get(name);
      if (at === undefined || at < pos) {
        at = nextOpener(lower, name, pos);
        next.set(name, at);
      }
      if (at === -1) {
        live.delete(name);
        continue;
      }
      if (best === -1 || at < best) {
        best = at;
        bestName = name;
      }
    }
    if (best === -1) break;
    const close = `</${bestName}>`;
    const shut = lower.indexOf(close, best + bestName.length + 1);
    if (shut === -1) {
      live.delete(bestName);
      continue;
    }
    out.push({ name: bestName, start: best, end: shut + close.length });
    pos = shut + close.length;
  }
  return out;
}

/** The markup with each of these elements, contents and all, replaced by a space. */
export function stripElements(html: string, names: string[], lower: string = asciiLower(html)): string {
  const parts: string[] = [];
  let pos = 0;
  for (const element of elements(html, names, lower)) {
    parts.push(html.slice(pos, element.start), " ");
    pos = element.end;
  }
  parts.push(html.slice(pos));
  return parts.join("");
}
