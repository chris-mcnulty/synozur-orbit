/**
 * Parses a bounce CSV (SendGrid export, Copilot bounce assessment, or plain
 * newline/comma-separated email list) into deduplicated lowercase emails.
 *
 * When a `recommendation` column is present (e.g. Copilot's assessment with
 * "Suppress", "Suppress (optional)", "Keep for now"), only rows whose
 * recommendation starts with "suppress" are included; other rows are counted
 * in `skippedByRecommendation` so the admin sees what was held back.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export interface ParsedBounceCsv {
  emails: string[];
  skippedByRecommendation: number;
  invalidRows: number;
}

export function parseBounceCsv(text: string): ParsedBounceCsv {
  const rawLines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (rawLines.length === 0) return { emails: [], skippedByRecommendation: 0, invalidRows: 0 };

  const firstCols = parseCsvLine(rawLines[0]).map(c => c.toLowerCase());
  const emailCol = firstCols.findIndex(c => c === "email" || c === "email_address" || c === "email address");
  const recCol = firstCols.findIndex(c => c === "recommendation");
  const hasHeader = emailCol !== -1;

  const startIdx = hasHeader ? 1 : 0;
  const seen = new Set<string>();
  let skippedByRecommendation = 0;
  let invalidRows = 0;

  for (let i = startIdx; i < rawLines.length; i++) {
    const cols = parseCsvLine(rawLines[i]);
    if (hasHeader && recCol !== -1) {
      const rec = (cols[recCol] ?? "").trim().toLowerCase();
      if (rec && !rec.startsWith("suppress")) {
        skippedByRecommendation++;
        continue;
      }
    }
    const candidate = (hasHeader ? cols[emailCol] : cols[0])?.trim().toLowerCase() ?? "";
    if (!candidate) continue;
    if (EMAIL_RE.test(candidate)) {
      seen.add(candidate);
    } else {
      invalidRows++;
    }
  }

  return { emails: Array.from(seen), skippedByRecommendation, invalidRows };
}
