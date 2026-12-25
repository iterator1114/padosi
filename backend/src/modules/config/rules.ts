/** App config (BE-14), legal pages (BE-44) and consents (BE-10): pure rules, no I/O. */

export const LEGAL_PAGES = ['guidelines', 'privacy', 'terms'] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number];

/** Figma RES-46 "Consent history". Terms & privacy is recorded at login (RES-02 "By continuing, you agree"). */
export const PURPOSES = ['terms_privacy', 'sos_location', 'whatsapp_updates'] as const;
export type Purpose = (typeof PURPOSES)[number];

export const LOCALES = ['en-IN', 'hi-IN'] as const;

/** Figma CON-14 "Type". */
export const BANNER_SEVERITIES = ['info', 'warning', 'outage'] as const;
export type BannerSeverity = (typeof BANNER_SEVERITIES)[number];
export const BANNER_LIMITS = { textChars: 200, maxDays: 7, history: 20 } as const;

export const LIMITS = { bodyChars: 50_000, titleChars: 80, whatsNew: 5, whatsNewChars: 80 } as const;

/** Before anything is published the version is 0. */
export const NOTHING_PUBLISHED = 0;

/** "Terms & privacy v2.3": the terms version, then the privacy version. */
export const termsVersion = (terms: number, privacy: number) => `${terms}.${privacy}`;

/** -1, 0 or 1, for "1.2.10" style versions. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The team writes plain text; the app shows it in a WebView. Blank line = new paragraph,
 * "# " = heading, "## " = smaller heading, "- " = list item. Everything is escaped, so no HTML gets in.
 */
export function toHtml(text: string): string {
  const out: string[] = [];
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    let para: string[] = [];
    let list: string[] = [];
    const flush = () => {
      if (para.length) out.push(`<p>${para.join('<br>')}</p>`);
      if (list.length) out.push(`<ul>${list.map((l) => `<li>${l}</li>`).join('')}</ul>`);
      para = [];
      list = [];
    };
    for (const line of lines) {
      if (line.startsWith('## ')) {
        flush();
        out.push(`<h3>${escape(line.slice(3).trim())}</h3>`);
      } else if (line.startsWith('# ')) {
        flush();
        out.push(`<h2>${escape(line.slice(2).trim())}</h2>`);
      } else if (line.startsWith('- ')) {
        if (para.length) flush();
        list.push(escape(line.slice(2).trim()));
      } else {
        if (list.length) flush();
        para.push(escape(line));
      }
    }
    flush();
  }
  return out.join('\n');
}
