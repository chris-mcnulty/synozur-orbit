export const EMAIL_FONT_STACK = "Arial,Helvetica,sans-serif";

/** Shared by the visual editor, export and sender. Does not change text or layout. */
export function normalizeFontFamily(html: string, stack = EMAIL_FONT_STACK): string {
  const doubleQuoted = stack.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const singleQuoted = stack.replace(/&/g, "&amp;").replace(/'/g, "&#39;");
  const family = /font-family:\s*(?:"[^"]*"|'[^']*'|&quot;(?:(?!&quot;)[\s\S])*&quot;|&#34;(?:(?!&#34;)[\s\S])*&#34;|&#39;(?:(?!&#39;)[\s\S])*&#39;|[^;{}"'])+/gi;

  // Browser editing/pasting can introduce legacy <font face> overrides. Give
  // these elements a matching inline CSS family as well, for email clients.
  let result = html.replace(/<font\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, tag => {
    tag = tag.replace(/\sface\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ` face="${doubleQuoted}"`);
    if (!/\sstyle\s*=/i.test(tag)) {
      return tag.replace(/>$/, ` style="font-family:${doubleQuoted}">`);
    }
    return tag.replace(/(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/i, (_, prefix, quote, css) => {
      const encoded = quote === '"' ? doubleQuoted : singleQuoted;
      const familyCss = /font-family\s*:/i.test(css) ? "" : `${css.trim() && !css.trim().endsWith(";") ? ";" : ""}font-family:${encoded}`;
      return `${prefix}${quote}${css}${familyCss}${quote}`;
    });
  });
  result = result.replace(/(\bstyle\s*=\s*")([^"]*?)"/gi,
    (_, prefix, css) => `${prefix}${css.replace(family, `font-family:${doubleQuoted}`)}"`);
  result = result.replace(/(\bstyle\s*=\s*')([^']*?)'/gi,
    (_, prefix, css) => `${prefix}${css.replace(family, `font-family:${singleQuoted}`)}'`);
  return result.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_, open, css, close) => `${open}${css.replace(family, `font-family:${stack}`)}${close}`);
}
