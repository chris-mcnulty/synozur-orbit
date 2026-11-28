import { load } from "cheerio";

function luminance(color: string): number | null {
  color = color.trim().replace(/\s*!important$/i, "");
  const rgb = color.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
  if (rgb && rgb.slice(1).every(c => Number(c) <= 255)) {
    return luminance("#" + rgb.slice(1).map(c => Number(c).toString(16).padStart(2, "0")).join(""));
  }
  const hex = color.trim().replace(/\s*!important$/i, "").match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  const named: Record<string, string> = { white: "#ffffff", black: "#000000" };
  if (!hex) return named[color.trim().toLowerCase()] ? luminance(named[color.trim().toLowerCase()]) : null;
  const expanded = hex.length === 3 ? [...hex].map(c => c + c).join("") : hex;
  const channels = [0, 2, 4].map(i => {
    const value = parseInt(expanded.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function property(style: string, name: string): string | undefined {
  return [...style.matchAll(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "gi"))].at(-1)?.[1].trim();
}

function setProperty(style: string, name: string, value: string): string {
  return `${style.replace(new RegExp(`(^|;)\\s*${name}\\s*:[^;]*`, "gi"), "$1").replace(/;?\s*$/, "")};${name}:${value}`.replace(/^;/, "");
}

/** Keep table-based email buttons readable even when a model supplies bad colors. */
export function repairEmailButtons(html: string): string {
  const $ = load(html, {}, /<!doctype\s|<(?:html|head|body)\b/i.test(html));
  let changed = false;
  $("td[bgcolor] > a").each((_index, anchor) => {
    const link = $(anchor);
    let style = link.attr("style") || "";
    const background = property(style, "background-color") || property(style, "background") || link.parent().attr("bgcolor") || "";
    const bg = luminance(background);
    if (bg === null) return;
    if (!property(style, "background-color") && !property(style, "background")) {
      style = setProperty(style, "background-color", background);
      style = setProperty(style, "border-radius", property(style, "border-radius") || "6px");
    }
    const contrast = (fg: number) => (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
    const foreground = property(style, "color");
    const fg = foreground ? luminance(foreground) : null;
    const readable = contrast(1) >= contrast(0) ? "#ffffff" : "#000000";
    if (!foreground || (fg !== null && contrast(fg) < 4.5)) style = setProperty(style, "color", readable);
    if (style !== (link.attr("style") || "")) {
      link.attr("style", style);
      changed = true;
    }
    link.find("[style]").each((_i, child) => {
      const inner = $(child);
      const css = inner.attr("style") || "";
      const color = property(css, "color");
      const value = color ? luminance(color) : null;
      if (value !== null && contrast(value) < 4.5) {
        inner.attr("style", setProperty(css, "color", readable));
        changed = true;
      }
    });
  });
  return changed ? $.html() : html;
}

const FLUID_MIN_PX = 480;
const MSO_GHOST_MARK = "data-orbit-fluid";

function fluidizeTag(tag: string): string {
  const name = tag.match(/^<(\w+)/)?.[1]?.toLowerCase();
  const attrWidth = Number(tag.match(/\swidth\s*=\s*["']?(\d+)(?![\d%])/i)?.[1] || 0);
  const styleMatch = tag.match(/\sstyle\s*=\s*(["'])(.*?)\1/i);
  const style = styleMatch?.[2] || "";
  const cssWidth = Number(style.match(/(?:^|;)\s*width\s*:\s*(\d+)px/i)?.[1] || 0);
  const cssMin = Number(style.match(/(?:^|;)\s*min-width\s*:\s*(\d+)px/i)?.[1] || 0);
  const fixed = Math.max(attrWidth, cssWidth, cssMin);
  if (fixed < FLUID_MIN_PX) return tag;
  const max = Math.min(fixed, 600);
  let css = style;
  for (const prop of ["width", "min-width", "max-width", "table-layout"]) {
    css = css.replace(new RegExp(`(^|;)\\s*${prop}\\s*:[^;]*`, "gi"), "$1");
  }
  css = css.split(";").map(s => s.trim()).filter(Boolean).join(";");
  css = `width:100%;max-width:${max}px${css ? ";" + css : ""}`;
  let out = tag.replace(/\swidth\s*=\s*(["']?)\d+\1/i, name === "div" ? "" : ' width="100%"');
  out = styleMatch
    ? out.replace(/\sstyle\s*=\s*(["'])(.*?)\1/i, ` style="${css}"`)
    : out.replace(/\s*(\/?)>$/, ` style="${css}"$1>`);
  return out;
}

/**
 * Fixed-width (560/600px) tables make mobile clients such as iOS Outlook
 * shrink the generated body while fluid appended sections keep full size, so
 * one email shows two text sizes. Convert wide fixed tables/cells to fluid
 * `width:100%;max-width:Npx`, leaving Outlook conditional (MSO) markup alone,
 * and give Outlook desktop (which ignores max-width) a fixed ghost table.
 */
export function makeEmailLayoutFluid(html: string): string {
  if (!html) return html;
  const parts = html.split(/(<!--[\s\S]*?-->)/);
  let changed = false;
  const out = parts.map(part => {
    if (part.startsWith("<!--")) return part;
    return part.replace(/<(?:table|td|div)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, tag => {
      const next = fluidizeTag(tag);
      if (next !== tag) changed = true;
      return next;
    });
  }).join("");
  const isDocument = /<!doctype\s|<(?:html|head|body)\b/i.test(html);
  if (!changed || isDocument || out.includes(MSO_GHOST_MARK) || !/^\s*<table\b/i.test(out)) {
    return changed ? out : html;
  }
  return `<!--[if mso]><table role="presentation" ${MSO_GHOST_MARK} width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->${out}<!--[if mso]></td></tr></table><![endif]-->`;
}

/** Repair only the known generated Header + Logo duplication, not content images. */
export function repairEmailVisuals(html: string): string {
  const $ = load(html, {}, /<!doctype\s|<(?:html|head|body)\b/i.test(html));
  const images = $("img");
  const first = images.eq(0);
  const second = images.eq(1);
  if (first.attr("alt")?.trim().toLowerCase() === "header" &&
      second.attr("alt")?.trim().toLowerCase() === "logo") {
    second.remove();
    html = $.html();
  }
  return makeEmailLayoutFluid(repairEmailButtons(html));
}
