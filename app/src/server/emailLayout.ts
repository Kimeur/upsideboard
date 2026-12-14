// The one layout every Upsideboard email uses: a marbled coral header (the sign-in page's painting, the same as the
// waitlist welcome email), the wordmark, one title, a short body, one square button, and the footer in the card.
// Pure (no Wasp, no imports) so the senders can be tested and previewed: src/auth/email-and-pass/emails.ts binds the
// footer and hands the result to the first-sync, alert and weekly emails.
// Email-client rules followed here: tables for layout, inline styles, a bulletproof button (a bgcolor cell around a
// padded link, plus VML for Outlook on Windows), no images or SVG (blocked or unsupported in many inboxes), and a dark
// palette for clients that honour prefers-color-scheme (Apple Mail, Outlook for Mac, iOS Mail).

export const esc = (t: unknown) =>
  String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type EmailLink = { label: string; href: string };
export type EmailContent = {
  // Hidden line shown after the subject in the inbox list.
  preheader?: string;
  // Small line above the title, e.g. the connection the email is about.
  eyebrow?: string;
  title: string;
  // Trusted HTML built with the helpers below (callers escape their data).
  body?: string;
  // Plain-text data, escaped here, shown in this order after body: paragraphs, facts table, rows, notes.
  paragraphs?: string[];
  facts?: { label: string; value: string }[];
  rows?: { title: string; text?: string; tone?: string }[];
  notes?: string[];
  cta?: EmailLink;
  // Shows the button's address under it, for inboxes where buttons don't work.
  ctaFallback?: boolean;
  // Smaller HTML after the button.
  after?: string;
  // Links in the footer, e.g. "Stop these emails".
  links?: EmailLink[];
};
export type EmailFooter = { line: string; contact?: string };
export type EmailLayout = (content: EmailContent) => string;

const MONO = "ui-monospace,'SF Mono',Menlo,Consolas,monospace";
const FONT = "'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const C = {
  page: "#e9ebee",
  card: "#ffffff",
  line: "#e3e5e9",
  ink: "#141517",
  body: "#3b3e44",
  muted: "#6b6f76",
  accent: "#f0735a",
  accentInk: "#1d1614",
  link: "#a8371f",
  panel: "#f6f7f9",
};

// Paragraph, list of rows, key/value table: the building blocks of a body.
export const p = (html: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${C.body}" class="ub-body">${html}</p>`;
export const strong = (text: string) => `<strong style="color:${C.ink};font-weight:700" class="ub-ink">${esc(text)}</strong>`;

// Rows of { title, text, tone }: a tinted bar on the left says how serious each one is.
const TONE: Record<string, string> = { high: "#d64532", medium: "#e3a02b", good: "#2f9e6b", info: "#8a8f98" };
export const rows = (items: { title: string; text?: string; tone?: string }[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">` +
  items
    .map(
      (r) =>
        `<tr><td width="4" style="width:4px;background:${TONE[r.tone ?? "info"] ?? TONE.info}" bgcolor="${TONE[r.tone ?? "info"] ?? TONE.info}"></td>` +
        `<td style="padding:10px 0 10px 14px;border-bottom:1px solid ${C.line}" class="ub-line">` +
        `<div style="font-size:15px;line-height:1.45;font-weight:700;color:${C.ink}" class="ub-ink">${esc(r.title)}</div>` +
        (r.text ? `<div style="font-size:15px;line-height:1.5;color:${C.body};padding-top:2px" class="ub-body">${esc(r.text)}</div>` : "") +
        `</td></tr><tr><td colspan="2" style="height:6px;line-height:6px;font-size:0">&nbsp;</td></tr>`,
    )
    .join("") +
  `</table>`;

export const facts = (items: { label: string; value: string }[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;background:${C.panel}" bgcolor="${C.panel}" class="ub-panel">` +
  items
    .map(
      (r, i) =>
        `<tr><td valign="top" style="padding:11px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:14px;line-height:1.5;color:${C.muted};width:38%" class="ub-muted ub-line">${esc(r.label)}</td>` +
        `<td valign="top" style="padding:11px 16px;${i ? `border-top:1px solid ${C.line};` : ""}font-size:15px;line-height:1.5;color:${C.ink};font-weight:600" class="ub-ink ub-line">${esc(r.value)}</td></tr>`,
    )
    .join("") +
  `</table>`;

// Table-cell bars, the same three as the site's logo: they show even when images are blocked.
const mark =
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;vertical-align:middle"><tr>` +
  [
    [11, C.ink, "ub-bar"],
    [15, C.ink, "ub-bar"],
    [21, C.accent, ""],
  ]
    .map(
      ([h, bg, cls], i) =>
        `<td valign="bottom" style="padding:0 ${i < 2 ? 3 : 0}px 0 0"><div class="${cls}" style="width:6px;height:${h}px;line-height:${h}px;font-size:0;background:${bg};border-radius:2px">&nbsp;</div></td>`,
    )
    .join("") +
  `</tr></table>`;

function button(cta: EmailLink) {
  const href = esc(cta.href);
  const label = esc(cta.label);
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 32px"><tr><td>` +
    `<!--[if mso]><v:rect xmlns:v="urn:schemas-microsoft-com:vml" href="${href}" style="height:50px;v-text-anchor:middle;width:280px" stroke="f" fillcolor="${C.accent}"><center style="color:${C.accentInk};font-family:Consolas,monospace;font-size:14px;font-weight:bold;letter-spacing:1px">${label.toUpperCase()}</center></v:rect><![endif]-->` +
    `<!--[if !mso]><!-->` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${C.accent}" style="background:${C.accent}">` +
    `<a href="${href}" target="_blank" style="display:inline-block;padding:16px 26px;font-family:${MONO};font-size:14px;line-height:18px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.accentInk};text-decoration:none">${label}</a>` +
    `</td></tr></table>` +
    `<!--<![endif]-->` +
    `</td></tr></table>`
  );
}

// The layout, with the footer line(s) fixed by the caller (emails.ts: cloud or self-hosted) and the address of the
// header picture (app/public/email/marble-hero.jpg on the site the email links to; 1120x480, shown at 560x240).
// Without a picture address the header is a plain coral band.
export function makeLayout(footer: EmailFooter, hero?: string): EmailLayout {
  return (m) => {
    const links = (m.links ?? [])
      .map((l) => `<a href="${esc(l.href)}" target="_blank" style="color:${C.muted};text-decoration:underline" class="ub-muted">${esc(l.label)}</a>`)
      .join(`<span style="color:${C.muted}" class="ub-muted">&nbsp;&middot;&nbsp;</span>`);
    const contact = footer.contact
      ? ` &middot; <a href="mailto:${esc(footer.contact)}" style="color:${C.muted};text-decoration:underline" class="ub-muted">${esc(footer.contact)}</a>`
      : "";
    const header = hero
      ? `<img src="${esc(hero)}" width="560" height="240" alt="" style="display:block;width:100%;max-width:560px;height:auto;border:0;background:${C.accent}">`
      : `<div style="height:12px;line-height:12px;font-size:0;background:${C.accent}">&nbsp;</div>`;
    return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(m.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0; padding:0; -webkit-text-size-adjust:100%; }
  a { color:${C.link}; }
  @media (max-width:600px) { .ub-pad { padding-left:24px !important; padding-right:24px !important; } .ub-title { font-size:28px !important; } }
  @media (prefers-color-scheme: dark) {
    .ub-page { background:#0e0f11 !important; }
    .ub-card { background:#18191d !important; }
    .ub-ink { color:#f1f2f4 !important; }
    .ub-body { color:#c9ccd2 !important; }
    .ub-muted { color:#9298a1 !important; }
    .ub-line { border-color:#2b2d33 !important; }
    .ub-panel { background:#22242a !important; }
    .ub-bar { background:#f1f2f4 !important; }
    .ub-link { color:#f59a86 !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.page}" class="ub-page">
${m.preheader ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};opacity:0">${esc(m.preheader)}${"&#8203;&nbsp;".repeat(40)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};font-family:${FONT}" class="ub-page">
<tr><td align="center" style="padding:40px 12px">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="max-width:560px;background:${C.card}" class="ub-card">
<tr><td style="padding:0;line-height:0;font-size:0">${header}</td></tr>
<tr><td style="padding:44px 56px 0" class="ub-pad">
${mark}<span style="font-family:${FONT};font-size:19px;line-height:24px;font-weight:800;letter-spacing:-0.3px;color:${C.ink};vertical-align:middle;padding-left:9px" class="ub-ink"><span style="color:${C.accent}">upside</span>board</span>
${m.eyebrow ? `<div style="margin:40px 0 10px;font-family:${MONO};font-size:13px;line-height:18px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${C.link}" class="ub-link">${esc(m.eyebrow)}</div>` : `<div style="height:40px;line-height:40px;font-size:0">&nbsp;</div>`}
<h1 style="margin:0 0 24px;font-family:${FONT};font-size:32px;line-height:1.15;font-weight:800;letter-spacing:-1px;color:${C.ink}" class="ub-ink ub-title">${esc(m.title)}</h1>
${m.body ?? ""}${(m.paragraphs ?? []).map((t) => p(esc(t))).join("")}${m.facts?.length ? facts(m.facts) : ""}${m.rows?.length ? rows(m.rows) : ""}${(m.notes ?? []).map((t) => p(esc(t))).join("")}
${m.cta ? button(m.cta) : ""}
${m.cta && m.ctaFallback ? `<p style="margin:-12px 0 24px;font-size:13px;line-height:1.5;color:${C.muted};word-break:break-all" class="ub-muted">Button not working? Paste this link into your browser:<br><a href="${esc(m.cta.href)}" target="_blank" style="color:${C.link}" class="ub-link">${esc(m.cta.href)}</a></p>` : ""}
${m.after ? `<div style="font-size:14px;line-height:1.6;color:${C.muted}" class="ub-muted">${m.after}</div>` : ""}
</td></tr>
<tr><td style="padding:36px 56px 44px" class="ub-pad">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${C.line};padding-top:24px;font-size:13px;line-height:1.7;color:${C.muted}" class="ub-muted ub-line">
${links ? `${links}<br>` : ""}${esc(footer.line)}${contact}
</td></tr></table>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
  };
}

// Plain-text footer lines, for the text part of each email.
export const textFooter = (footer: EmailFooter) => `\n\n--\n${footer.line}${footer.contact ? `\n${footer.contact}` : ""}`;
