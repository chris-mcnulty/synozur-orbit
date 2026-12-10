/**
 * Every content asset chosen for an email should be reachable from it. The
 * email writer tends to reuse the call-to-action URL for every button, so a
 * white paper introduced in its own section ends up with a button that points
 * at the assessment instead. This module:
 *   - describes the link rules for the prompt, and
 *   - repairs the generated HTML deterministically: a *repeated* link whose
 *     own section names a selected asset (that the email never links) is
 *     pointed at that asset. The first use of any URL is never touched, so the
 *     user's explicit call to action always keeps its destination.
 */

export interface LinkableAsset {
  title: string | null | undefined;
  url: string | null | undefined;
}

const ANCHOR_RE = /<a\b([^>]*?)\bhref\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a>/gi;

/** Page titles often carry a " | Site Name" suffix that never appears in body copy. */
export function displayTitle(title: string | null | undefined): string {
  return (title ?? "").split(/\s+[|–—]\s+/)[0].trim();
}

function normalizeText(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/gi, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeUrl(u: string): string {
  return u.replace(/&amp;/gi, "&").trim().replace(/\/+$/, "").toLowerCase();
}

function linkableAssets(assets: LinkableAsset[]) {
  return assets
    .filter(a => a.url && /^https?:\/\//i.test(a.url))
    .map(a => ({ url: a.url!.trim(), title: displayTitle(a.title) }))
    // Short titles ("Overview") would match unrelated copy.
    .filter(a => a.title.length >= 12);
}

/** Prompt section that ties each asset to its own URL. Empty when no asset has a URL. */
export function buildAssetLinkRules(assets: LinkableAsset[], callToAction?: string | null): string {
  const withUrls = assets.filter(a => a.url && /^https?:\/\//i.test(a.url));
  if (withUrls.length === 0) return "";
  const lines = withUrls.map(a => `- "${displayTitle(a.title) || a.url}" → ${a.url!.trim()}`);
  return `## Link Rules
Each content asset has its own destination:
${lines.join("\n")}
- Every link or button must go to the destination of the thing it promotes. A section or button about a content asset links to THAT asset's URL above.
${callToAction ? "- The Call to Action URL is only for the primary call-to-action button. Never reuse it for a button that promotes a different asset.\n" : ""}- Link every content asset listed above at least once.
- Never give two buttons that promote different things the same URL.`;
}

/**
 * Point repeated links at the selected asset their section is about. Returns
 * the repaired HTML and the titles of assets that are still not linked
 * anywhere in the email, so the editor can warn the user. An asset whose
 * section leads into a deliberate first-use link (for example a maturity
 * model whose assessment lives at the call-to-action URL) counts as covered.
 */
export function repairAssetLinks(html: string, assets: LinkableAsset[]): { html: string; repaired: number; unlinkedAssets: string[] } {
  const candidates = linkableAssets(assets);
  const allWithUrls = assets.filter(a => a.url && /^https?:\/\//i.test(a.url));
  const isLinked = (body: string, url: string) => {
    const target = normalizeUrl(url);
    for (const m of Array.from(body.matchAll(ANCHOR_RE))) {
      if (normalizeUrl(m[3]) === target) return true;
    }
    return false;
  };

  let repaired = 0;
  let out = html;
  const covered = new Set<string>();
  if (candidates.length > 0) {
    const anchors = Array.from(html.matchAll(ANCHOR_RE)).map(m => ({
      start: m.index!,
      end: m.index! + m[0].length,
      full: m[0],
      href: m[3],
      quote: m[2],
    }));
    const hrefCounts = new Map<string, number>();
    for (const a of anchors) hrefCounts.set(normalizeUrl(a.href), (hrefCounts.get(normalizeUrl(a.href)) ?? 0) + 1);

    const missing = candidates.filter(c => !isLinked(html, c.url));
    const seen = new Set<string>();
    const edits: Array<{ start: number; end: number; text: string }> = [];
    let segmentStart = 0;
    for (const a of anchors) {
      const key = normalizeUrl(a.href);
      const firstUse = !seen.has(key);
      seen.add(key);
      // The section that leads into this link, plus the link's own text.
      const section = normalizeText(html.slice(segmentStart, a.end));
      segmentStart = a.end;
      if (firstUse) for (const c of candidates) if (section.includes(normalizeText(c.title))) covered.add(c.url);
      if (firstUse || (hrefCounts.get(key) ?? 0) < 2 || missing.length === 0) continue;
      const matches = missing.filter(c => section.includes(normalizeText(c.title)));
      if (matches.length !== 1) continue; // ambiguous or unrelated: leave as written
      const target = matches[0];
      const escaped = target.url.replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "%22");
      const text = a.full.replace(/\bhref\s*=\s*(["']).*?\1/i, `href=${a.quote}${escaped}${a.quote}`);
      edits.push({ start: a.start, end: a.end, text });
      missing.splice(missing.indexOf(target), 1);
      repaired++;
    }
    for (const e of edits.reverse()) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }

  const unlinkedAssets = allWithUrls
    .filter(a => !isLinked(out, a.url!) && !covered.has(a.url!.trim()))
    .map(a => displayTitle(a.title) || a.url!);
  return { html: out, repaired, unlinkedAssets };
}
