---
name: Email HTML rendering rules
description: Hard-won rules for SendGrid/HubSpot email HTML — images, tracking links, CTA buttons, dark mode, CAN-SPAM.
---

# Email HTML rendering rules

- **Never rewrite `<img src>` through the `/r/` tracking redirector.** `wrapOutboundLinksInText` once matched a logo's absolute URL inside `src="..."` and turned it into a redirect (image rendered as garbage). The replacer now skips any occurrence preceded by `src=` (case/whitespace tolerant).
- **Recipients fetch images from the public internet.** Relative `/objects/` or `/public-objects/` srcs break. At send time the sender publishes private objects to the public bucket (deterministic `email-images/<id>` path) and absolutizes srcs with baseUrl — gated on tenant ownership (path referenced by tenant's content/brand asset), `image/*` MIME, 10 MB cap, or a pasted private path could leak via `/public-objects/`.
- **Never add `background-color:inherit !important` dark-mode CSS.** It wipes `td bgcolor` on CTA buttons/stat cards → invisible buttons. Use `color-scheme: light` meta only; also `hardenCtaButtons` copies td bgcolor onto the anchor inline style.
- **AI email prompt must not generate About/sign-off/footer** — the platform appends the General Information section + compliance footer at send time; otherwise About appears twice.
- **Header/logo selection:** logo = brand asset with "logo" in name or assetType logo (never "any image"); a brand asset named `*header*` becomes the full-width prebuilt header image via HEADER_RULE in marketing-saturn.ts.
- **Email preview isolation:** App-wide navigation/link styling must not override email HTML colors, including in the contenteditable editor. **Why:** A global important inherit rule made white CTA text appear dark in preview. **How to apply:** Verify computed browser colors, not just the HTML; enforce readable button contrast independently of model instructions.
- **CAN-SPAM:** `tenants.mailing_address` (migration 0079) injected into HTML+text footers; editable in Settings → Branding. Sends are not yet blocked when empty (follow-up task exists).

## HTML export portability

Treat an HTML export as content that will leave Orbit, not as an authenticated in-app preview. Apply image sizing inline so stripping the document head does not restore native-size images. Keep smaller, explicitly sized logos small.

**Why:** The user reported embedded images appearing much too large or missing in HTML exports. A valid-looking preview does not prove that a recipient can fetch its images, and silently returning private URLs makes a failed export look successful.

**How to apply:** Both saved and unsaved exports must prepare images with tenant ownership checks intact. Refuse known-unusable private, temporary, or attachment-only sources rather than silently delivering broken export HTML; never weaken publication ownership checks to make an image appear.

## Fluid layout, not fixed 560px tables
Generated bodies must use `width:100%;max-width:560px` wrappers; the repair pipeline converts wide fixed tables/cells and adds one Outlook ghost table (fragments only).
**Why:** iOS Outlook shrank the fixed-width AI body while fluid appended sections stayed full size, so one email showed two text sizes (Nov 2026).
**How to apply:** never reintroduce fixed pixel table widths or `table-layout:fixed`; leave `<!--[if mso]>` markup untouched.

## Click tracking
Orbit's HTTPS `/r/` links carry `?e=<recipient unsubscribe token>` per recipient; SendGrid click tracking is off when Orbit wrapping succeeded (its branded link was HTTP-only). Attribution requires the recipient's tenant to match the link's tenant and shares first-click logic with the SendGrid webhook so clicks are never double-counted.
SendGrid branded link fix (Nov 2026, user decision): use SendGrid Auto SSL for Link Branding (DNS `_acme-challenge` CNAME + `_cf-custom-hostname` TXT), not a self-built Cloudflare proxy. Once it is HTTPS, keep account click tracking on as the fallback for sends where Orbit wrapping fails.

## Selected email font wins over pasted formatting
Treat the email's selected Body Font as authoritative across pasted and manually edited paragraphs, while preserving their wording, color, size and layout.

**Why:** The user explicitly requested font consistency after editing made the body alternate between Avenir and Arial. Preserving clipboard typography must not override their chosen brand font.

**How to apply:** Use the same normalization in editing and outbound rendering. Font changes must retain unsaved visual edits. Distinguish actual client web-font limitations from inconsistent overrides within one message.
