/**
 * Email Sections Renderer
 *
 * Deterministic, email-safe HTML for the three conventional supplementary
 * sections appended after a campaign email's main message:
 *   1. Case study card  — image left / text right on desktop, stacked on mobile
 *   2. Upcoming events + Recent updates — two columns on desktop, stacked on mobile
 *
 * Layout uses the "fluid hybrid" pattern: side-by-side blocks are
 * display:inline-block divs with max-widths, so they stack naturally on
 * narrow screens WITHOUT media queries. That makes the layout survive the
 * HubSpot copy/paste path (which strips <head>/<style>) as well as Orbit's
 * own SendGrid sends. Media queries in the send-time wrapper are purely
 * progressive enhancement.
 *
 * All body text is 16px minimum for mobile readability.
 */

import { db } from "../db";
import { brandAssets, conferences, contentAssets, tenants } from "@shared/schema";
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { defaultFeaturedButtonLabel, emailBlockSchema, type EmailBlock } from "@shared/email-blocks";

export interface SectionGeneralInfo {
  senderSignoff?: string | null;   // e.g. "Best,"
  senderName?: string | null;      // e.g. "Chris McNulty"
  senderTitle?: string | null;     // e.g. "CTO, Synozur"
  aboutTitle?: string | null;      // e.g. "About Synozur"
  aboutText?: string | null;
  aboutImageUrl?: string | null;
}

export interface SectionCaseStudy {
  title: string;
  blurb: string;        // 2-4 sentence summary; plain text (will be escaped)
  quote?: string | null;
  url?: string | null;
  imageUrl?: string | null;
}

export interface SectionEvent {
  name: string;
  dateLabel: string;    // e.g. "April 21-23, 2026"
  location?: string | null;
  website?: string | null;
}

export interface SectionPost {
  title: string;
  url?: string | null;
}

export interface RenderSectionsInput {
  caseStudy?: SectionCaseStudy | null;
  events?: SectionEvent[];
  posts?: SectionPost[];
  eventsCalendarUrl?: string | null;
  blogIndexUrl?: string | null;    // link to the full blog under the blog column
  blogSectionTitle?: string | null; // heading for the blog column (default "From Our Blog")
  blogIntro?: string | null;        // short message shown above the post list
  generalInfo?: SectionGeneralInfo | null;
  /** Ordered content blocks, already resolved against their assets. */
  blocks?: ResolvedEmailBlock[];
  brandPrimary?: string;   // link/heading accent
}

export type ResolvedEmailBlock =
  | { type: "heading"; text: string; intro?: string | null }
  | {
      type: "gallery";
      title?: string | null;
      columns: 2 | 3;
      /** `unavailable` entries exist only in editor previews (never sends/exports). */
      images: Array<{ url: string; alt: string; caption?: string | null; linkUrl?: string | null; unavailable?: boolean }>;
    }
  | {
      type: "featured";
      title?: string | null;
      layout: "list" | "grid";
      items: Array<{ title: string; description?: string | null; imageUrl?: string | null; url?: string | null; buttonLabel: string; unavailable?: boolean }>;
    };

/**
 * Keep case-study blurbs scannable: cut at a sentence boundary near maxChars.
 * AI summaries can run several paragraphs — an email card needs 2-3 sentences.
 */
export function truncateBlurb(text: string, maxChars = 300): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= maxChars) return t;
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [t];
  let out = "";
  for (const s of sentences) {
    if (out && (out + s).trim().length > maxChars) break;
    out += s;
  }
  out = out.trim();
  if (!out) out = t.slice(0, maxChars).trim() + "…";
  return out;
}

const FONT = "font-family:Arial,Helvetica,sans-serif;";
const BODY_TEXT = `${FONT}font-size:16px;line-height:1.55;color:#333333;`;
const H2 = `${FONT}font-size:20px;line-height:1.3;color:#1a1a1a;font-weight:bold;margin:0 0 12px 0;`;

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function link(href: string, text: string, color: string): string {
  return `<a href="${esc(href)}" target="_blank" style="color:${color};text-decoration:underline;">${esc(text)}</a>`;
}

/** Case study: image-left / text-right on desktop, stacked on mobile. */
function renderCaseStudy(cs: SectionCaseStudy, brand: string): string {
  // 240px wrapper with 20px right padding (border-box) = 220px image + a
  // visible gutter between image and text on desktop (MSO path has its own
  // 20px spacer cell).
  const img = cs.imageUrl
    ? `<div style="display:inline-block;width:100%;max-width:240px;vertical-align:top;box-sizing:border-box;padding:0 20px 12px 0;">
        ${cs.url ? `<a href="${esc(cs.url)}" target="_blank">` : ""}<img src="${esc(cs.imageUrl)}" alt="${esc(cs.title)}" width="220" style="width:100%;max-width:220px;height:auto;display:block;border-radius:6px;border:0;">${cs.url ? "</a>" : ""}
      </div><!--
      -->`
    : "";
  const textMax = cs.imageUrl ? 320 : 560;
  const titleHtml = cs.url ? link(cs.url, cs.title, brand) : `<span style="color:#1a1a1a;">${esc(cs.title)}</span>`;
  // Outlook's Word engine ignores inline-block/max-width — give it a fixed
  // two-cell table via MSO conditionals; all other clients use the fluid divs.
  const msoOpen = cs.imageUrl
    ? `<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td width="220" valign="top"><![endif]-->`
    : "";
  const msoMid = cs.imageUrl ? `<!--[if mso]></td><td width="20">&nbsp;</td><td width="320" valign="top"><![endif]-->` : "";
  const msoClose = cs.imageUrl ? `<!--[if mso]></td></tr></table><![endif]-->` : "";
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;">
  <tr><td style="padding:24px 16px;background:#f7f7f9;border-radius:8px;">
    <h2 style="${H2}">Case Study</h2>
    <div style="font-size:0;text-align:left;">
      ${msoOpen}${img}${msoMid}<div style="display:inline-block;width:100%;max-width:${textMax}px;vertical-align:top;">
        <div style="${BODY_TEXT}${cs.imageUrl ? "padding:8px 0 0 0;" : ""}">
          <p style="margin:0 0 10px 0;${BODY_TEXT}font-weight:bold;">${titleHtml}</p>
          <p style="margin:0 0 10px 0;${BODY_TEXT}">${esc(truncateBlurb(cs.blurb))}</p>
          ${cs.quote ? `<p style="margin:0 0 10px 0;${BODY_TEXT}font-style:italic;color:#444444;">${esc(cs.quote)}</p>` : ""}
          ${cs.url ? `<p style="margin:0;${BODY_TEXT}"><a href="${esc(cs.url)}" target="_blank" style="color:${brand};text-decoration:underline;font-weight:bold;">Read the full case study &rarr;</a></p>` : ""}
        </div>
      </div>${msoClose}
    </div>
  </td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="font-size:0;line-height:0;height:24px;">&nbsp;</td></tr></table>`;
}

/** Events + From Our Blog: two fluid columns that stack on mobile. */
function renderTwoColumn(
  events: SectionEvent[],
  posts: SectionPost[],
  eventsCalendarUrl: string | null | undefined,
  blogIndexUrl: string | null | undefined,
  brand: string,
  blogSectionTitle?: string | null,
  blogIntro?: string | null,
): string {
  const eventItems = events
    .map(ev => {
      const name = ev.website ? link(ev.website, ev.name, brand) : `<strong>${esc(ev.name)}</strong>`;
      const meta = [ev.dateLabel, ev.location].filter(Boolean).map(x => esc(x!)).join(" · ");
      return `<li style="margin:0 0 10px 0;${BODY_TEXT}">${name}${meta ? ` — ${meta}` : ""}</li>`;
    })
    .join("\n");
  const postItems = posts
    .map(p => `<li style="margin:0 0 10px 0;${BODY_TEXT}">${p.url ? link(p.url, p.title, brand) : esc(p.title)}</li>`)
    .join("\n");

  // 280 px each = 560 px total, which fits inside the ~568 px inner width of the
  // 600 px outer table with 16 px side padding.  Using 290 px (= 580 px total)
  // caused the columns to wrap in Gmail and other clients that honour max-width.
  // The MSO ghost-table cells below use the same 280 px value.
  const eventsCol = events.length
    ? `<div style="display:inline-block;width:100%;max-width:280px;vertical-align:top;">
        <div style="padding:0 12px 24px 0;">
          <h2 style="${H2}">Upcoming Events</h2>
          <ul style="margin:0;padding:0 0 0 20px;">${eventItems}</ul>
          ${eventsCalendarUrl ? `<p style="margin:12px 0 0 0;${BODY_TEXT}">Find the latest details on our ${link(eventsCalendarUrl, "Events Calendar", brand)}.</p>` : ""}
        </div>
      </div>`
    : "";
  const postsCol = posts.length
    ? `<div style="display:inline-block;width:100%;max-width:280px;vertical-align:top;">
        <div style="padding:0 0 24px 0;">
          <h2 style="${H2}">${esc(blogSectionTitle?.trim() || "From Our Blog")}</h2>
          ${blogIntro?.trim() ? `<p style="margin:0 0 10px 0;${BODY_TEXT}">${esc(blogIntro.trim())}</p>` : ""}
          <ul style="margin:0;padding:0 0 0 20px;">${postItems}</ul>
          ${blogIndexUrl ? `<p style="margin:12px 0 0 0;${BODY_TEXT}">${link(blogIndexUrl, "Read more on our blog →", brand)}</p>` : ""}
        </div>
      </div>`
    : "";

  if (!eventsCol && !postsCol) return "";
  const both = Boolean(eventsCol && postsCol);
  // MSO conditional fixed-width two-cell table for Outlook desktop.
  const msoOpen = both
    ? `<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td width="280" valign="top"><![endif]-->`
    : "";
  const msoMid = both ? `<!--[if mso]></td><td width="280" valign="top"><![endif]-->` : "";
  const msoClose = both ? `<!--[if mso]></td></tr></table><![endif]-->` : "";
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;">
  <tr><td style="padding:8px 16px 0 16px;border-top:1px solid #e5e5e5;">
    <div style="font-size:0;text-align:left;padding-top:16px;">
      ${msoOpen}${eventsCol}${both ? "<!--\n      -->" : ""}${msoMid}${postsCol}${msoClose}
    </div>
  </td></tr>
</table>`;
}

/**
 * Insert the sections block into an email body safely:
 * - fragment bodies: append at the end;
 * - full HTML documents: insert before </body> so the sections aren't
 *   dropped by clients that stop parsing after </html>.
 * No-op if the body already contains a sections block.
 */
export function appendSectionsToBody(body: string, sectionsHtml: string | null | undefined): string {
  if (!sectionsHtml?.trim() || body.includes("orbit:sections:start")) return body;
  if (/<\/body>/i.test(body)) {
    return body.replace(/<\/body>/i, `${sectionsHtml}</body>`);
  }
  return `${body}\n${sectionsHtml}`;
}

/** General info block: sign-off + About company. Rendered last, below the content sections. */
function renderGeneralInfo(g: SectionGeneralInfo): string {
  const hasSignoff = g.senderName || g.senderTitle;
  const hasAbout = g.aboutTitle || g.aboutText;
  if (!hasSignoff && !hasAbout) return "";

  const signoffHtml = hasSignoff ? `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;">
  <tr><td style="padding:24px 16px 8px 16px;">
    ${g.senderSignoff ? `<p style="margin:0 0 6px 0;${BODY_TEXT}">${esc(g.senderSignoff)}</p>` : ""}
    ${g.senderName ? `<p style="margin:0 0 2px 0;${BODY_TEXT}font-weight:bold;">${esc(g.senderName)}</p>` : ""}
    ${g.senderTitle ? `<p style="margin:0;${BODY_TEXT}color:#444444;">${esc(g.senderTitle)}</p>` : ""}
  </td></tr>
</table>` : "";

  if (!hasAbout) return signoffHtml;

  const img = g.aboutImageUrl
    ? `<div style="display:inline-block;width:100%;max-width:240px;vertical-align:top;box-sizing:border-box;padding:0 20px 12px 0;">
        <img src="${esc(g.aboutImageUrl)}" alt="${esc(g.aboutTitle ?? "")}" width="220" style="width:100%;max-width:220px;height:auto;display:block;border-radius:6px;border:0;">
      </div><!--
      -->`
    : "";
  const textMax = g.aboutImageUrl ? 300 : 560;
  const msoOpen = g.aboutImageUrl
    ? `<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td width="220" valign="top"><![endif]-->`
    : "";
  const msoMid = g.aboutImageUrl ? `<!--[if mso]></td><td width="20">&nbsp;</td><td width="300" valign="top"><![endif]-->` : "";
  const msoClose = g.aboutImageUrl ? `<!--[if mso]></td></tr></table><![endif]-->` : "";

  const aboutHtml = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;">
  <tr><td style="padding:${hasSignoff ? "0" : "24px"} 16px 24px 16px;border-top:1px solid #e5e5e5;">
    <div style="padding-top:24px;font-size:0;text-align:left;">
      ${msoOpen}${img}${msoMid}<div style="display:inline-block;width:100%;max-width:${textMax}px;vertical-align:top;">
        <div style="${BODY_TEXT}${g.aboutImageUrl ? "padding:8px 0 0 0;" : ""}">
          ${g.aboutTitle ? `<p style="margin:0 0 10px 0;${BODY_TEXT}font-weight:bold;">${esc(g.aboutTitle)}</p>` : ""}
          ${g.aboutText ? `<p style="margin:0;${BODY_TEXT}">${esc(g.aboutText)}</p>` : ""}
        </div>
      </div>${msoClose}
    </div>
  </td></tr>
</table>`;

  return signoffHtml + aboutHtml;
}


// ── Reusable content blocks ────────────────────────────────────────────────

const SAFE_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
function safeBrand(color: string): string {
  return SAFE_COLOR.test(color) ? color : "#7C3AED";
}

const SPACER = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="font-size:0;line-height:0;height:16px;">&nbsp;</td></tr></table>`;

function blockShell(inner: string): string {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;margin:0 auto;">
  <tr><td style="padding:16px 16px 8px 16px;">
${inner}
  </td></tr>
</table>`;
}

/** Bulletproof (table-based) button that survives Outlook and HubSpot paste. */
function emailButton(href: string, label: string, brand: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 0 0;"><tr><td bgcolor="${brand}" style="background:${brand};border-radius:6px;"><a href="${esc(href)}" target="_blank" style="display:inline-block;padding:12px 22px;${FONT}font-size:16px;line-height:1.2;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;">${esc(label)}</a></td></tr></table>`;
}

/**
 * Editor-preview placeholder for an archived/deleted asset. Never produced
 * for sends or exports — resolveEmailBlocks only emits unavailable entries
 * when the caller asks for preview markers.
 */
function unavailablePlaceholder(what: string, name?: string | null): string {
  const label = name?.trim() ? `${what} “${esc(name.trim())}”` : what;
  return `<div data-orbit-unavailable="true" style="box-sizing:border-box;border:2px dashed #DC2626;border-radius:6px;background:#FEF2F2;padding:12px;${FONT}font-size:16px;line-height:1.4;color:#991B1B;">
          <strong>Unavailable:</strong> ${label} was archived or deleted and will be left out when this email is sent.
        </div>`;
}

function renderHeadingBlock(b: Extract<ResolvedEmailBlock, { type: "heading" }>, brand: string): string {
  return blockShell(`    <h2 style="${FONT}font-size:24px;line-height:1.3;color:${brand};font-weight:bold;margin:0 0 ${b.intro ? "8px" : "0"} 0;">${esc(b.text)}</h2>
    ${b.intro ? `<p style="margin:0;${BODY_TEXT}">${esc(b.intro)}</p>` : ""}`);
}

function blockTitle(title: string | null | undefined): string {
  return title?.trim() ? `<h2 style="${H2}">${esc(title.trim())}</h2>` : "";
}

/** Gallery: 2 or 3 fluid columns on desktop, one per row on narrow screens. */
function renderGalleryBlock(b: Extract<ResolvedEmailBlock, { type: "gallery" }>, brand: string): string {
  const cols = b.columns === 2 ? 2 : 3;
  const cellW = cols === 2 ? 280 : 186;
  const imgW = cellW - 12;
  const cells = b.images.map((im) => {
    if (im.unavailable) {
      return `<div style="display:inline-block;width:100%;max-width:${cellW}px;vertical-align:top;box-sizing:border-box;padding:0 12px 16px 0;">${unavailablePlaceholder("Image", im.caption)}</div>`;
    }
    const img = `<img src="${esc(im.url)}" alt="${esc(im.alt)}" width="${imgW}" style="width:100%;max-width:${imgW}px;height:auto;display:block;border-radius:6px;border:0;">`;
    const linked = im.linkUrl ? `<a href="${esc(im.linkUrl)}" target="_blank">${img}</a>` : img;
    const caption = im.caption
      ? `<p style="margin:8px 0 0 0;${BODY_TEXT}">${im.linkUrl ? link(im.linkUrl, im.caption, brand) : esc(im.caption)}</p>`
      : "";
    return `<div style="display:inline-block;width:100%;max-width:${cellW}px;vertical-align:top;box-sizing:border-box;padding:0 12px 16px 0;">${linked}${caption}</div>`;
  });
  // Outlook desktop: fixed-width rows of `cols` cells.
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += cols) {
    const slice = cells.slice(i, i + cols);
    const msoCells = slice.map((cell, j) =>
      `${j === 0 ? `<!--[if mso]><tr><td width="${cellW}" valign="top"><![endif]-->` : `<!--[if mso]></td><td width="${cellW}" valign="top"><![endif]-->`}${cell}`,
    ).join("<!--\n      -->");
    rows.push(`${msoCells}<!--[if mso]></td></tr><![endif]-->`);
  }
  return blockShell(`    ${blockTitle(b.title)}
    <div style="font-size:0;text-align:left;">
      <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><![endif]-->${rows.join("<!--\n      -->")}<!--[if mso]></table><![endif]-->
    </div>`);
}

/** Featured items: image-beside-text list, or a two-column card grid. */
function renderFeaturedBlock(b: Extract<ResolvedEmailBlock, { type: "featured" }>, brand: string): string {
  const text = (it: (typeof b.items)[number]) => {
    const title = it.url ? link(it.url, it.title, brand) : `<span style="color:#1a1a1a;">${esc(it.title)}</span>`;
    return `<p style="margin:0 0 8px 0;${BODY_TEXT}font-size:18px;font-weight:bold;">${title}</p>
          ${it.description ? `<p style="margin:0;${BODY_TEXT}">${esc(truncateBlurb(it.description, 260))}</p>` : ""}
          ${it.url ? emailButton(it.url, it.buttonLabel, brand) : ""}`;
  };
  const image = (it: (typeof b.items)[number], width: number) => {
    if (!it.imageUrl) return "";
    const img = `<img src="${esc(it.imageUrl)}" alt="${esc(it.title)}" width="${width}" style="width:100%;max-width:${width}px;height:auto;display:block;border-radius:6px;border:0;">`;
    return it.url ? `<a href="${esc(it.url)}" target="_blank">${img}</a>` : img;
  };

  if (b.layout === "grid") {
    const cells = b.items.map((it) => it.unavailable
      ? `<div style="display:inline-block;width:100%;max-width:280px;vertical-align:top;box-sizing:border-box;padding:0 12px 24px 0;">${unavailablePlaceholder("Item", it.title)}</div>`
      : `<div style="display:inline-block;width:100%;max-width:280px;vertical-align:top;box-sizing:border-box;padding:0 12px 24px 0;">
        ${it.imageUrl ? `<div style="padding:0 0 12px 0;">${image(it, 268)}</div>` : ""}
        <div style="${BODY_TEXT}">${text(it)}</div>
      </div>`);
    const rows: string[] = [];
    for (let i = 0; i < cells.length; i += 2) {
      const pair = cells.slice(i, i + 2);
      rows.push(`<!--[if mso]><tr><td width="280" valign="top"><![endif]-->${pair[0]}${pair[1] ? `<!--\n      --><!--[if mso]></td><td width="280" valign="top"><![endif]-->${pair[1]}` : ""}<!--[if mso]></td></tr><![endif]-->`);
    }
    return blockShell(`    ${blockTitle(b.title)}
    <div style="font-size:0;text-align:left;">
      <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><![endif]-->${rows.join("<!--\n      -->")}<!--[if mso]></table><![endif]-->
    </div>`);
  }

  const items = b.items.map((it) => {
    if (it.unavailable) return `<div style="padding:0 0 20px 0;">${unavailablePlaceholder("Item", it.title)}</div>`;
    const hasImg = !!it.imageUrl;
    const textMax = hasImg ? 320 : 560;
    const msoOpen = hasImg ? `<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td width="220" valign="top"><![endif]-->` : "";
    const msoMid = hasImg ? `<!--[if mso]></td><td width="20">&nbsp;</td><td width="320" valign="top"><![endif]-->` : "";
    const msoClose = hasImg ? `<!--[if mso]></td></tr></table><![endif]-->` : "";
    const img = hasImg
      ? `<div style="display:inline-block;width:100%;max-width:240px;vertical-align:top;box-sizing:border-box;padding:0 20px 12px 0;">${image(it, 220)}</div><!--
      -->`
      : "";
    return `<div style="font-size:0;text-align:left;padding:0 0 20px 0;">
      ${msoOpen}${img}${msoMid}<div style="display:inline-block;width:100%;max-width:${textMax}px;vertical-align:top;">
        <div style="${BODY_TEXT}">${text(it)}</div>
      </div>${msoClose}
    </div>`;
  });
  return blockShell(`    ${blockTitle(b.title)}
    ${items.join("\n    ")}`);
}

export function renderEmailBlocks(blocks: ResolvedEmailBlock[], brandPrimary?: string): string {
  const brand = safeBrand(brandPrimary || "#7C3AED");
  return blocks
    .map((b) => {
      if (b.type === "heading") return renderHeadingBlock(b, brand);
      if (b.type === "gallery") return b.images.length ? renderGalleryBlock(b, brand) : "";
      return b.items.length ? renderFeaturedBlock(b, brand) : "";
    })
    .filter(Boolean)
    .join(SPACER);
}

export interface BlockResolution {
  blocks: ResolvedEmailBlock[];
  /** Referenced assets that are archived, deleted, or outside this scope. */
  missing: { contentAssetIds: string[]; brandAssetIds: string[] };
}

/**
 * Resolve stored blocks against their current assets (tenant + market scoped).
 * Archived or deleted assets are dropped; a gallery or featured block whose
 * assets are all gone is dropped entirely.
 */
export interface ResolveBlocksOptions {
  /**
   * Editor preview only: keep archived/deleted assets as `unavailable`
   * placeholders (and keep blocks whose assets are all gone) so editors can
   * see what will be dropped. Sends and exports must never set this.
   */
  markUnavailable?: boolean;
}

export async function resolveEmailBlocks(
  blocks: EmailBlock[] | null | undefined,
  context: { tenantDomain: string; marketId: string },
  options: ResolveBlocksOptions = {},
): Promise<BlockResolution> {
  const mark = options.markUnavailable === true;
  // Stored JSON is re-validated per block so one malformed entry never takes
  // down the whole sections render.
  const list = (Array.isArray(blocks) ? blocks : []).flatMap((raw) => {
    const parsed = emailBlockSchema.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
  const brandIds = new Set<string>();
  const contentIds = new Set<string>();
  for (const b of list) {
    if (b.type === "gallery") b.images.forEach((im) => brandIds.add(im.brandAssetId));
    if (b.type === "featured") b.items.forEach((it) => {
      contentIds.add(it.contentAssetId);
      if (it.imageBrandAssetId) brandIds.add(it.imageBrandAssetId);
    });
  }
  const [brandRows, contentRows] = await Promise.all([
    brandIds.size
      ? db.select({ id: brandAssets.id, name: brandAssets.name, url: brandAssets.url, fileUrl: brandAssets.fileUrl })
          .from(brandAssets)
          .where(and(
            inArray(brandAssets.id, Array.from(brandIds)),
            eq(brandAssets.tenantDomain, context.tenantDomain),
            eq(brandAssets.marketId, context.marketId),
            ne(brandAssets.status, "archived"),
          ))
      : Promise.resolve([] as any[]),
    contentIds.size
      ? db.select({
          id: contentAssets.id, title: contentAssets.title, url: contentAssets.url, assetType: contentAssets.assetType,
          leadImageUrl: contentAssets.leadImageUrl, aiSummary: contentAssets.aiSummary,
          description: contentAssets.description, overview: contentAssets.overview,
        })
          .from(contentAssets)
          .where(and(
            inArray(contentAssets.id, Array.from(contentIds)),
            eq(contentAssets.tenantDomain, context.tenantDomain),
            eq(contentAssets.marketId, context.marketId),
            ne(contentAssets.status, "archived"),
          ))
      : Promise.resolve([] as any[]),
  ]);
  const brandById = new Map((brandRows as any[]).map((r) => [r.id, r]));
  const contentById = new Map((contentRows as any[]).map((r) => [r.id, r]));
  const brandUrl = (id?: string | null) => {
    const r = id ? brandById.get(id) : null;
    return r ? (r.fileUrl || r.url || null) as string | null : null;
  };

  const resolved: ResolvedEmailBlock[] = [];
  for (const b of list) {
    if (b.type === "heading") {
      resolved.push({ type: "heading", text: b.text, intro: b.intro ?? null });
    } else if (b.type === "gallery") {
      const images = b.images.flatMap((im) => {
        const r = brandById.get(im.brandAssetId);
        const url = brandUrl(im.brandAssetId);
        if (r && url) return [{ url, alt: im.caption || r.name || "", caption: im.caption ?? null, linkUrl: im.linkUrl ?? null }];
        return mark ? [{ url: "", alt: "", caption: im.caption ?? null, linkUrl: null, unavailable: true }] : [];
      });
      if (images.length) resolved.push({ type: "gallery", title: b.title ?? null, columns: b.columns === 2 ? 2 : 3, images });
    } else {
      const items = b.items.flatMap((it) => {
        const r = contentById.get(it.contentAssetId);
        if (!r) return mark ? [{ title: it.title || "", description: null, imageUrl: null, url: null, buttonLabel: "", unavailable: true }] : [];
        return [{
          title: it.title || r.title,
          description: it.description || r.aiSummary || r.description || r.overview || null,
          imageUrl: brandUrl(it.imageBrandAssetId) || r.leadImageUrl || null,
          url: r.url || null,
          buttonLabel: it.buttonLabel || defaultFeaturedButtonLabel(r),
        }];
      });
      if (items.length) resolved.push({ type: "featured", title: b.title ?? null, layout: b.layout === "grid" ? "grid" : "list", items });
    }
  }
  return {
    blocks: resolved,
    missing: {
      contentAssetIds: Array.from(contentIds).filter((id) => !contentById.has(id)),
      brandAssetIds: Array.from(brandIds).filter((id) => !brandById.has(id)),
    },
  };
}

export function renderEmailSections(input: RenderSectionsInput): string {
  const brand = input.brandPrimary || "#7C3AED";
  const parts: string[] = [];
  if (input.caseStudy) parts.push(renderCaseStudy(input.caseStudy, brand));
  const twoCol = renderTwoColumn(input.events ?? [], input.posts ?? [], input.eventsCalendarUrl, input.blogIndexUrl, brand, input.blogSectionTitle, input.blogIntro);
  if (twoCol) parts.push(twoCol);
  const blocksHtml = input.blocks?.length ? renderEmailBlocks(input.blocks, brand) : "";
  if (blocksHtml) parts.push(blocksHtml);
  const genInfo = renderGeneralInfo(input.generalInfo ?? {});
  if (genInfo) parts.push(genInfo);
  if (!parts.length) return "";
  return `\n<!-- orbit:sections:start -->\n${parts.join("\n")}\n<!-- orbit:sections:end -->\n`;
}

/** Shape of the JSONB `sections` column on generated_emails. */
export interface SectionsConfig {
  caseStudyAssetId?: string | null;
  eventIds?: string[];
  blogAssetIds?: string[];
  eventsCalendarUrl?: string | null;
  blogIndexUrl?: string | null;
  blogSectionTitle?: string | null;
  blogIntro?: string | null;
  generalInfo?: SectionGeneralInfo | null;
  blocks?: EmailBlock[];
}

/**
 * Remove an AI-generated "About …" block from the main email body when the
 * configured sections already include an About block — older saved emails
 * were generated before the prompt forbade the AI from writing its own,
 * which produced two About sections in the final output.
 *
 * Conservative: only removes the nearest enclosing <tr> (or, failing that,
 * the heading plus its immediately following paragraph), and only when the
 * removed chunk is small and does not contain the deterministic sections
 * marker.
 */
export function stripDuplicateAboutSection(html: string, aboutTitle?: string | null, companyName?: string | null): string {
  // Only remove headings that unambiguously duplicate the configured About
  // block: the exact configured title (e.g. "About Synozur"), "About Us",
  // or "About <company name>". A generic /^About/ match would eat
  // legitimate content like "About the webinar".
  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titles = ["About Us"];
  if (aboutTitle?.trim()) titles.push(aboutTitle.trim());
  if (companyName?.trim()) titles.push(`About ${companyName.trim()}`);
  const titleAlt = titles.map(escapeRe).join("|");
  // Tolerate inline markup inside the heading (e.g. <h2><strong>About Us</strong></h2>)
  // and non-heading "headings" the AI sometimes emits as a bold paragraph.
  const inner = `(?:\\s|<[^>]+>)*`;
  const patterns = [
    new RegExp(`<(h[1-4])\\b[^>]*>${inner}(?:${titleAlt})${inner}<\\/\\1>`, "i"),
    new RegExp(`<p\\b[^>]*>${inner}<(?:strong|b)\\b[^>]*>\\s*(?:${titleAlt})\\s*<\\/(?:strong|b)>${inner}<\\/p>`, "i"),
  ];
  let out = html;
  // Remove every duplicate occurrence (AI has been seen writing About at both
  // the top and bottom of the body), with a hard cap as a safety valve.
  for (let pass = 0; pass < 4; pass++) {
    let m: RegExpExecArray | null = null;
    for (const re of patterns) {
      m = re.exec(out);
      if (m) break;
    }
    if (!m) break;
    const headStart = m.index;
    const headEnd = m.index + m[0].length;
    // Prefer removing the enclosing <tr> row (AI emails are table-based) —
    // but only when the row is provably an isolated About block: small, no
    // other headings, no nested tables/CTA modules, and not our own sections.
    const trStart = out.lastIndexOf("<tr", headStart);
    const trEndIdx = out.indexOf("</tr>", headEnd);
    if (trStart !== -1 && trEndIdx !== -1) {
      const chunk = out.slice(trStart, trEndIdx + 5);
      const headingCount = (chunk.match(/<h[1-4]\b/gi) ?? []).length;
      const isolated =
        chunk.length < 4000 &&
        !chunk.includes("orbit:sections") &&
        headingCount <= 1 &&
        !/<table\b/i.test(chunk) &&        // nested module (CTA button table, etc.)
        !/<a\b[^>]*class="[^"]*btn/i.test(chunk);
      if (isolated) {
        out = out.slice(0, trStart) + out.slice(trEndIdx + 5);
        continue;
      }
    }
    // Fallback: heading + the paragraph immediately after it.
    const after = out.slice(headEnd);
    const pMatch = /^\s*<p\b[^>]*>[\s\S]{0,2000}?<\/p>/i.exec(after);
    const removeEnd = headEnd + (pMatch ? pMatch[0].length : 0);
    out = out.slice(0, headStart) + out.slice(removeEnd);
  }
  return out;
}

/**
 * Re-render sections HTML from the stored selection config at send/export time
 * so changes to event dates, blog post titles, or archived/deleted items are
 * reflected in the outbound email rather than carrying the stale snapshot that
 * was saved when the user clicked "Save sections".
 *
 * Archived or deleted items are silently dropped from the rendered output.
 * Returns null when there is no config or the config produces no visible content.
 */
export async function reRenderSectionsHtml(
  sections: SectionsConfig | null | undefined,
  context: { tenantDomain: string; marketId: string },
  options: ResolveBlocksOptions = {},
): Promise<string | null> {
  if (!sections) return null;

  const { caseStudyAssetId, eventIds, blogAssetIds, eventsCalendarUrl, blogIndexUrl, blogSectionTitle, blogIntro, generalInfo } = sections;
  const wantedEventIds = Array.isArray(eventIds) ? eventIds.filter(Boolean) : [];
  const wantedBlogIds = Array.isArray(blogAssetIds) ? blogAssetIds.filter(Boolean) : [];
  const storedBlocks = Array.isArray(sections.blocks) ? sections.blocks : [];

  if (!caseStudyAssetId && !wantedEventIds.length && !wantedBlogIds.length && !storedBlocks.length) return null;

  // Event IDs mix sources: "ca_<uuid>" → content-asset events (workshops,
  // webinars), "mcp_*" → website-MCP events (not in our DB, dropped here),
  // everything else → conferences. Passing prefixed IDs to the conferences
  // query used to throw (invalid uuid), which silently killed the whole
  // re-render — and with it, the events column in send/export output.
  const caEventIds = wantedEventIds.filter(id => id.startsWith("ca_")).map(id => id.slice(3));
  const confEventIds = wantedEventIds.filter(id => !id.startsWith("ca_") && !id.startsWith("mcp_"));

  const [caseStudyRows, eventRows, caEventRows, blogRows, tenantRows] = await Promise.all([
    caseStudyAssetId
      ? db.select().from(contentAssets)
          .where(and(
            eq(contentAssets.id, caseStudyAssetId),
            eq(contentAssets.tenantDomain, context.tenantDomain),
            eq(contentAssets.marketId, context.marketId),
            eq(contentAssets.status, "active"),
          ))
          .limit(1)
      : Promise.resolve([] as any[]),
    confEventIds.length
      ? db.select().from(conferences)
          .where(and(
            inArray(conferences.id, confEventIds),
            eq(conferences.tenantDomain, context.tenantDomain),
            or(eq(conferences.marketId, context.marketId), isNull(conferences.marketId)),
          ))
          .orderBy(conferences.startDate)
      : Promise.resolve([] as any[]),
    caEventIds.length
      ? db.select().from(contentAssets)
          .where(and(
            inArray(contentAssets.id, caEventIds),
            eq(contentAssets.tenantDomain, context.tenantDomain),
            eq(contentAssets.marketId, context.marketId),
            ne(contentAssets.status, "archived"),
          ))
          .orderBy(contentAssets.assetDate)
      : Promise.resolve([] as any[]),
    wantedBlogIds.length
      ? db.select().from(contentAssets)
          .where(and(
            inArray(contentAssets.id, wantedBlogIds),
            eq(contentAssets.tenantDomain, context.tenantDomain),
            eq(contentAssets.marketId, context.marketId),
            eq(contentAssets.status, "active"),
          ))
      : Promise.resolve([] as any[]),
    db.select({ primaryColor: tenants.primaryColor })
      .from(tenants)
      .where(eq(tenants.domain, context.tenantDomain))
      .limit(1),
  ]);

  const fmtDate = (d: Date | null) =>
    d ? new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";
  const fmtRange = (s: Date | null, e: Date | null) => {
    if (!s) return "";
    if (!e || new Date(e).toDateString() === new Date(s).toDateString()) return fmtDate(s);
    const sd = new Date(s), ed = new Date(e);
    if (sd.getMonth() === ed.getMonth() && sd.getFullYear() === ed.getFullYear()) {
      return `${sd.toLocaleDateString("en-US", { month: "long", day: "numeric" })}-${ed.getDate()}, ${ed.getFullYear()}`;
    }
    return `${fmtDate(s)} – ${fmtDate(e)}`;
  };

  // Sort blog posts chronologically (newest first) by publish date, falling
  // back to createdAt; silently skip items archived/deleted since the config
  // was saved.
  const blogById = new Map((blogRows as any[]).map((r: any) => [r.id, r]));
  const posts: SectionPost[] = wantedBlogIds
    .map((id: string) => blogById.get(id))
    .filter(Boolean)
    .sort((a: any, b: any) => {
      const da = new Date(a.assetDate ?? a.createdAt ?? 0).getTime();
      const db2 = new Date(b.assetDate ?? b.createdAt ?? 0).getTime();
      return db2 - da;
    })
    .map((r: any) => ({ title: r.title, url: r.url || null }));

  // Merge conference + content-asset events, preserving the user's selected order.
  const confById = new Map((eventRows as any[]).map((r: any) => [r.id, r]));
  const caById = new Map((caEventRows as any[]).map((r: any) => [r.id, r]));
  const eventsData: SectionEvent[] = wantedEventIds
    .map((id: string) => {
      if (id.startsWith("ca_")) {
        const r = caById.get(id.slice(3));
        return r ? {
          name: r.title as string,
          dateLabel: fmtDate(r.assetDate),
          location: null,
          website: r.url || null,
        } as SectionEvent : null;
      }
      const ev = confById.get(id);
      return ev ? {
        name: ev.name as string,
        dateLabel: fmtRange(ev.startDate, ev.endDate),
        location: ev.location || null,
        website: ev.website || null,
      } as SectionEvent : null;
    })
    .filter((e): e is SectionEvent => e !== null);

  // Blocks resolve after the legacy section queries so emails without blocks
  // issue exactly the same queries as before.
  const resolvedBlocks = storedBlocks.length ? (await resolveEmailBlocks(storedBlocks, context, options)).blocks : [];

  const cs = (caseStudyRows as any[])[0];
  const html = renderEmailSections({
    caseStudy: cs
      ? {
          title: cs.title,
          blurb: cs.aiSummary || cs.description || cs.overview || "",
          url: cs.url || null,
          imageUrl: cs.leadImageUrl || null,
        }
      : null,
    events: eventsData,
    posts,
    eventsCalendarUrl: eventsCalendarUrl || null,
    blogIndexUrl: blogIndexUrl || null,
    blogSectionTitle: blogSectionTitle || null,
    blogIntro: blogIntro || null,
    generalInfo: generalInfo || null,
    blocks: resolvedBlocks,
    brandPrimary: tenantRows[0]?.primaryColor || undefined,
  });

  // With blocks configured, an empty render means every referenced asset is
  // gone — return "" so callers don't fall back to the stale stored snapshot.
  if (!html && storedBlocks.length) return "";
  return html || null;
}

/**
 * Editor preview of UNSAVED section selections. Uses the same re-render as
 * send/export, plus visible placeholders for archived/deleted block assets.
 * A sign-off/About-only config renders too (send/export get it from the
 * saved snapshot, which "Save sections" always renders).
 */
export async function renderSectionsPreviewHtml(
  sections: SectionsConfig,
  context: { tenantDomain: string; marketId: string },
): Promise<string> {
  const html = await reRenderSectionsHtml(sections, context, { markUnavailable: true });
  if (html !== null) return html;
  return renderEmailSections({ generalInfo: sections.generalInfo ?? null });
}
