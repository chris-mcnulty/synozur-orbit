/**
 * Web pages often carry SEO title suffixes such as
 * "Where the Operating Model Meets the Budget | The Synozur Alliance".
 * Imported as an asset title, the suffix repeats in every newsletter block
 * and social post that names the asset. This finds such a suffix so the
 * import form can offer to remove it. It never changes a title on its own.
 */

export interface SeoTitleSuffix {
  /** Title with the suffix removed. */
  clipped: string;
  /** The removed text, including its separator (e.g. " | The Synozur Alliance"). */
  suffix: string;
}

const MAX_SUFFIX_WORDS = 10;
// Product names can be short ("Vega | The Synozur Alliance"); the user reviews every clip.
const MIN_CLIPPED_LENGTH = 3;

function words(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Brand words taken from the page's domain and any known company names. */
function brandTokens(url?: string | null, brandNames: Array<string | null | undefined> = []): Set<string> {
  const tokens = new Set<string>();
  if (url) {
    try {
      const host = new URL(url).hostname.replace(/^www\./i, "");
      const parts = host.split(".");
      // Registrable name: "synozur" from "synozur.com", "orion" from "orion.synozur.com".
      for (const p of parts.slice(0, -1)) if (p.length >= 3) tokens.add(p.toLowerCase());
    } catch {
      /* not a URL — domain matching just doesn't apply */
    }
  }
  const stop = new Set(["the", "and", "inc", "llc", "ltd", "co", "group", "company"]);
  for (const name of brandNames) {
    for (const w of words(name ?? "")) if (w.length >= 3 && !stop.has(w)) tokens.add(w);
  }
  return tokens;
}

function mentionsBrand(segment: string, tokens: Set<string>): boolean {
  const segWords = words(segment);
  const squashed = segWords.join("");
  for (const t of Array.from(tokens)) {
    if (segWords.includes(t) || squashed.includes(t)) return true;
  }
  return false;
}

/**
 * Detect an SEO suffix. A " | ..." tail is treated as a suffix whenever the
 * text before it is a real title (page titles almost never use a pipe inside
 * the headline). Dash, colon-free " – " / " — " / " · " / " - " tails only count
 * when they name the site or company, because dashes are common in real titles.
 */
export function detectSeoTitleSuffix(
  title: string | null | undefined,
  opts: { url?: string | null; brandNames?: Array<string | null | undefined> } = {},
): SeoTitleSuffix | null {
  const raw = (title ?? "").trim();
  if (!raw) return null;
  const tokens = brandTokens(opts.url, opts.brandNames);

  // Pipe: clip at the first " | " — middle segments are SEO taglines too
  // ("Maturity Model | Free AI Spend Assessment | The Synozur Alliance").
  const pipe = raw.search(/\s+\|\s+/);
  if (pipe > 0) {
    const clipped = raw.slice(0, pipe).trim();
    const tail = raw.slice(pipe);
    const tailWords = words(tail).length;
    if (clipped.length >= MIN_CLIPPED_LENGTH && tailWords > 0 && (tailWords <= MAX_SUFFIX_WORDS || mentionsBrand(tail, tokens))) {
      return { clipped, suffix: tail };
    }
  }

  // Other separators: only the last segment, and only if it names the brand.
  const m = raw.match(/^(.*\S)(\s+[-–—·•]\s+)([^-–—·•|]+)$/);
  if (m) {
    const clipped = m[1].trim();
    const segment = m[3].trim();
    if (
      clipped.length >= MIN_CLIPPED_LENGTH &&
      words(segment).length <= MAX_SUFFIX_WORDS &&
      tokens.size > 0 &&
      mentionsBrand(segment, tokens)
    ) {
      return { clipped, suffix: m[2] + m[3] };
    }
  }
  return null;
}
