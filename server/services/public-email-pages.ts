export type EmailPageBrand = {
  name?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  secondaryColor?: string | null;
};

type SubscriptionType = {
  id: string;
  name: string;
  description: string | null;
  isTransactional: boolean;
  optedOut: boolean;
};

export function escapePublicHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return character;
    }
  });
}

function validHex(value: string | null | undefined): string | undefined {
  if (!value || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim())) return undefined;
  const hex = value.trim().slice(1);
  const expanded = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  return `#${expanded.toLowerCase()}`;
}

function safeLogoUrl(value: string | null | undefined): string | undefined {
  if (!value || /[\u0000-\u0020\\]/.test(value)) return undefined;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function rgb(hex: string): [number, number, number] {
  const value = hex.slice(1);
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const channels = rgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function darken(hex: string, factor: number): string {
  const channels = rgb(hex).map((channel) => Math.round(channel * factor));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function accessibleButtonColor(color: string): { background: string; foreground: string } {
  const lightText = "#ffffff";
  const darkText = "#211a31";
  if (contrastRatio(lightText, color) >= 4.5) return { background: color, foreground: lightText };
  if (contrastRatio(darkText, color) >= 4.5) return { background: color, foreground: darkText };
  let adjusted = color;
  for (let factor = 0.92; factor >= 0.3; factor -= 0.04) {
    adjusted = darken(color, factor);
    if (contrastRatio(lightText, adjusted) >= 4.5) {
      return { background: adjusted, foreground: lightText };
    }
  }
  return { background: "#49336f", foreground: lightText };
}

function pageStyles(primary: string, secondary: string, button: { background: string; foreground: string }): string {
  return `
    :root {
      color-scheme: light;
      --brand-primary: ${primary};
      --brand-secondary: ${secondary};
      --button-bg: ${button.background};
      --button-fg: ${button.foreground};
      --ink: #30283c;
      --muted: #70687b;
      --line: #e8e1ec;
      --paper: #fffdfa;
      --surface: color-mix(in srgb, var(--brand-primary) 5%, #fffdfa);
      --focus: #5b3a84;
    }
    * { box-sizing: border-box; }
    html { min-width: 320px; background: #f3f4f1; }
    body {
      min-height: 100vh;
      margin: 0;
      padding: clamp(24px, 7vw, 76px) 18px;
      color: var(--ink);
      background:
        radial-gradient(ellipse at 12% 8%, color-mix(in srgb, var(--brand-secondary) 12%, transparent), transparent 34rem),
        radial-gradient(ellipse at 100% 96%, color-mix(in srgb, var(--brand-primary) 10%, transparent), transparent 32rem),
         #f3f4f1;
      font-family: "Avenir Next", "Segoe UI", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .page { width: 100%; max-width: 680px; margin: 0 auto; }
    .brandline { display: flex; align-items: center; gap: 12px; min-height: 42px; margin: 0 0 22px 5px; }
    .brand-logo {
      display: block; width: auto; max-width: 172px; max-height: 42px; object-fit: contain;
      border-radius: 5px;
    }
    .brand-name { color: var(--ink); font-size: 15px; font-weight: 700; letter-spacing: .015em; }
    .card {
      position: relative; overflow: hidden; padding: clamp(26px, 6vw, 48px);
      border: 1px solid color-mix(in srgb, var(--brand-primary) 13%, #e8e1ec);
      border-radius: 22px; background: var(--paper);
      box-shadow: 0 22px 58px rgba(51, 35, 67, .09), 0 3px 10px rgba(51, 35, 67, .035);
    }
    .card::before {
      position: absolute; inset: 0 0 auto; height: 5px; content: "";
      background: linear-gradient(90deg, var(--brand-primary), var(--brand-secondary));
    }
    .eyebrow {
      margin: 0 0 12px; color: var(--brand-primary); font-size: 11px;
      font-weight: 750; letter-spacing: .14em; text-transform: uppercase;
    }
    h1 { margin: 0; max-width: 16ch; font-size: clamp(28px, 6vw, 42px); line-height: 1.08; letter-spacing: -.045em; }
    .recipient {
      margin: 15px 0 0; color: var(--muted); font-size: 14px; line-height: 1.6;
      overflow-wrap: anywhere;
    }
    .intro { margin: 25px 0 20px; color: #50485b; font-size: 15px; line-height: 1.65; }
    .saved {
      display: flex; align-items: flex-start; gap: 12px; margin: 22px 0 18px;
      padding: 15px 16px; border: 1px solid #b9dbc8; border-radius: 12px;
      color: #245b3b; background: #edf7f0; font-size: 14px; line-height: 1.55;
    }
    .saved-mark {
      display: grid; flex: 0 0 22px; width: 22px; height: 22px; place-items: center;
      border-radius: 50%; color: #fff; background: #34764d; font-size: 13px; font-weight: 700;
    }
    .type-list { margin: 22px 0 0; border-top: 1px solid var(--line); }
    .type-row {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
      gap: 18px; padding: 19px 0; border-bottom: 1px solid var(--line);
    }
    .type-name { margin: 0; font-size: 15px; line-height: 1.45; font-weight: 700; }
    .type-description { margin: 5px 0 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
    .always-badge {
      display: inline-block; margin-left: 8px; padding: 3px 8px; border-radius: 999px;
      color: #57416f; background: #eee7f4; font-size: 10px; font-weight: 700;
      letter-spacing: .045em; vertical-align: 2px; white-space: nowrap;
    }
    .choice {
      display: flex; min-height: 42px; align-items: center; gap: 9px; padding: 7px 10px;
      border: 1px solid var(--line); border-radius: 10px; color: #554d60;
      font-size: 12px; font-weight: 650; white-space: nowrap;
    }
    .choice input {
      width: 19px; height: 19px; margin: 0; accent-color: var(--brand-primary);
      cursor: pointer;
    }
    .choice input:disabled { cursor: not-allowed; }
    button {
      display: inline-flex; min-height: 50px; align-items: center; justify-content: center;
      padding: 13px 22px; border: 0; border-radius: 11px; color: var(--button-fg);
      background: var(--button-bg); font: inherit; font-size: 14px; font-weight: 700;
      cursor: pointer; transition: transform 160ms ease, background-color 160ms ease, box-shadow 160ms ease;
      box-shadow: 0 5px 14px color-mix(in srgb, var(--brand-primary) 22%, transparent);
    }
    button:hover { transform: translateY(-1px); box-shadow: 0 8px 18px color-mix(in srgb, var(--brand-primary) 26%, transparent); }
    button:active { transform: translateY(0); }
    a { color: var(--brand-primary); text-underline-offset: 3px; }
    a:hover { text-decoration-thickness: 2px; }
    :focus-visible { outline: 3px solid color-mix(in srgb, var(--brand-secondary) 70%, #fff); outline-offset: 3px; }
    input:focus-visible { outline-offset: 2px; }
    .form-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-top: 25px; }
    .form-note { color: var(--muted); font-size: 12px; line-height: 1.5; }
    .no-types {
      margin: 23px 0 0; padding: 19px 20px; border: 1px solid var(--line);
      border-radius: 13px; color: #51495c; background: var(--surface);
      font-size: 14px; line-height: 1.7;
    }
    .unsubscribe {
      margin-top: 30px; padding-top: 20px; border-top: 1px solid var(--line);
      color: var(--muted); font-size: 13px; line-height: 1.65;
    }
    .unsubscribe a { display: inline-block; margin-top: 4px; font-weight: 700; }
    .status-panel {
      margin: 26px 0 0; padding: 20px; border: 1px solid #e8c8c4;
      border-radius: 14px; background: #fbf0ee;
    }
    .status-panel strong { display: block; color: #743b39; font-size: 16px; line-height: 1.4; }
    .status-panel p { margin: 8px 0 0; color: #674f4c; font-size: 14px; line-height: 1.65; }
    .recovery-copy { margin: 20px 0 0; color: #5e5668; font-size: 14px; line-height: 1.7; }
    .footer {
      margin: 18px 0 0; color: #807789; font-size: 11px; line-height: 1.6;
      text-align: center;
    }
    @media (max-width: 520px) {
      body { padding: 30px 14px; }
      .brandline { margin: 0 0 16px 3px; }
      .card { border-radius: 17px; }
      .type-row { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .choice { width: fit-content; }
      button { width: 100%; }
      .form-actions { align-items: stretch; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; animation-duration: .01ms !important; }
    }
  `;
}

export function renderPublicEmailPage({
  title,
  heading,
  email,
  bodyHtml,
  brand,
}: {
  title: string;
  heading: string;
  email?: string;
  bodyHtml: string;
  brand?: EmailPageBrand;
}): string {
  const sender = brand?.name?.trim() || "Orbit";
  const primary = validHex(brand?.primaryColor) ?? "#7041a6";
  const secondary = validHex(brand?.secondaryColor) ?? "#bd6b9e";
  const button = accessibleButtonColor(primary);
  const logo = safeLogoUrl(brand?.logoUrl);
  const brandMarkup = logo
    ? `<img class="brand-logo" src="${escapePublicHtml(logo)}" alt="${escapePublicHtml(sender)}" />`
    : `<span class="brand-name">${escapePublicHtml(sender)}</span>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="robots" content="noindex, nofollow">
  <title>${escapePublicHtml(title)}</title>
  <style>${pageStyles(primary, secondary, button)}</style>
</head>
<body>
  <main class="page">
    <div class="brandline">${brandMarkup}</div>
    <section class="card" aria-labelledby="page-heading">
      <p class="eyebrow">A note from ${escapePublicHtml(sender)}</p>
      <h1 id="page-heading">${escapePublicHtml(heading)}</h1>
      ${email ? `<p class="recipient">${escapePublicHtml(email)}</p>` : ""}
      ${bodyHtml}
    </section>
    <p class="footer">Your email relationship is managed directly with ${escapePublicHtml(sender)}.</p>
  </main>
</body>
</html>`;
}

export function preferenceCenterHtml(
  token: string,
  email: string,
  types: SubscriptionType[],
  justSaved = false,
  globallyUnsubscribed = false,
  allowGlobalResubscribe = false,
  brand?: EmailPageBrand,
): string {
  const sender = brand?.name?.trim() || "Orbit";
  const enc = encodeURIComponent(token);
  const saved = justSaved
    ? `<div class="saved" role="status"><span class="saved-mark" aria-hidden="true">✓</span><span>Your email preferences have been saved.</span></div>`
    : "";

  if (globallyUnsubscribed) {
    const globalBody = `${saved}
      <div class="status-panel" role="status">
        <strong>You are unsubscribed from marketing emails.</strong>
        <p>You will not receive marketing emails from ${escapePublicHtml(sender)}. Transactional messages, such as receipts or security notices, may still arrive.</p>
      </div>
      ${allowGlobalResubscribe
        ? `<form method="POST" action="/p/${escapePublicHtml(enc)}" class="form-actions"><input type="hidden" name="action" value="resubscribe_all"><button type="submit">Resubscribe and manage preferences</button></form>`
        : `<p class="recovery-copy">To ask about opting back in, contact ${escapePublicHtml(sender)}. This page cannot clear recovery holds or resubscribe you to all categories.</p>`}`;
    return renderPublicEmailPage({
      title: "Email preferences",
      heading: "Your email preferences",
      email,
      bodyHtml: globalBody,
      brand,
    });
  }

  const typeRows = types.length === 0
    ? `<p class="no-types">You receive marketing updates from ${escapePublicHtml(sender)}. To stop marketing email, use the unsubscribe option below.</p>`
    : `<div class="type-list">${types.map((type) => {
      const name = escapePublicHtml(type.name);
      const checked = !type.optedOut ? " checked" : "";
      const disabled = type.isTransactional ? " disabled" : "";
      const description = type.description
        ? `<p class="type-description">${escapePublicHtml(type.description)}</p>`
        : "";
      const badge = type.isTransactional ? `<span class="always-badge">Transactional</span>` : "";
      const inputId = `preference-${type.id}`;
      return `<div class="type-row">
        <div>
          <p class="type-name">${name}${badge}</p>
          ${description}
          ${type.isTransactional ? `<p class="type-description">These messages may still be sent for receipts, security, or account servicing.</p>` : ""}
        </div>
        <label class="choice" for="${escapePublicHtml(inputId)}">
          <input id="${escapePublicHtml(inputId)}" type="checkbox" name="optedin_${escapePublicHtml(type.id)}"${checked}${disabled}>
          <span>${type.isTransactional ? "Always on" : "Subscribed"}</span>
        </label>
      </div>`;
    }).join("")}</div>`;

  const canSave = types.some((type) => !type.isTransactional);
  const body = `${saved}
    <p class="intro">${types.length === 0
      ? "Your sender relationship is shown here. You can stop marketing email using the option below."
      : `Choose which types of email you receive from ${escapePublicHtml(sender)}. Transactional messages may still arrive even when you unsubscribe from marketing categories.`}</p>
    <form method="POST" action="/p/${escapePublicHtml(enc)}">
      ${typeRows}
      ${canSave
        ? `<div class="form-actions"><button type="submit">Save preferences</button><span class="form-note">Changes apply to the selected marketing categories.</span></div>`
        : ""}
    </form>
    <div class="unsubscribe">
      Want to stop all marketing email from ${escapePublicHtml(sender)}?<br>
      <a href="/u/${escapePublicHtml(enc)}">Unsubscribe from all marketing emails</a>
    </div>`;

  return renderPublicEmailPage({
    title: "Email preferences",
    heading: "Your email preferences",
    email,
    bodyHtml: body,
    brand,
  });
}
