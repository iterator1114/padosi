import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

/**
 * Print-ready A4 invite poster (Figma CON-04, BE-42): the colony's name, a large QR that opens the
 * invite link, and three steps, in English and Hindi together, so one poster works at every gate.
 * Hindi uses Noto Sans Devanagari (SIL Open Font License, assets/fonts); it has no Latin letters, so
 * words like "RWA" inside a Hindi line are set in Helvetica. The QR is drawn as vectors.
 */

type LocalText = { en: string; hi?: string };
type Doc = PDFKit.PDFDocument;

const font = (file: string) => fileURLToPath(new URL(`../../../assets/fonts/${file}`, import.meta.url));
const HI = font('NotoSansDevanagari-Regular.ttf');
const HI_BOLD = font('NotoSansDevanagari-Bold.ttf');

const C = {
  brand: '#3530a8',
  brandSubtle: '#eeeefb',
  marigold: '#f4a340',
  accentSubtle: '#fff3e2',
  ink: '#16161f',
  ink2: '#55556a',
  line: '#d6d6e0',
};

const W = 595.28;
const H = 841.89;
const M = 48;
const INNER = W - 2 * M;

type TextStyle = {
  size: number;
  bold?: boolean;
  color: string;
  width: number;
  align?: 'left' | 'center' | 'right';
};

/**
 * A line or paragraph that mixes Devanagari and Latin. pdfkit's own `continued` runs drift when
 * centred, so words are measured and placed here: each run in a font that has its letters, all on
 * one baseline, wrapped at `width`. Returns the y below the last line.
 */
function mixed(doc: Doc, text: string, x: number, y: number, s: TextStyle) {
  const fontFor = (run: string) =>
    /[A-Za-z]/.test(run) ? (s.bold ? 'Helvetica-Bold' : 'Helvetica') : s.bold ? 'hi-bold' : 'hi';
  const measure = (run: string) => doc.font(fontFor(run)).fontSize(s.size).widthOfString(run);
  const words = text
    .split(/ +/)
    .filter(Boolean)
    .map((w) => {
      const runs = w.split(/([A-Za-z][A-Za-z0-9:/.?_@-]*)/).filter(Boolean);
      return { runs, width: runs.reduce((sum, r) => sum + measure(r), 0) };
    });
  const space = doc.font('Helvetica').fontSize(s.size).widthOfString(' ');

  const lines: (typeof words)[] = [];
  let line: typeof words = [];
  let lineWidth = 0;
  for (const w of words) {
    const next = line.length ? lineWidth + space + w.width : w.width;
    if (line.length && next > s.width) {
      lines.push(line);
      line = [w];
      lineWidth = w.width;
    } else {
      line.push(w);
      lineWidth = next;
    }
  }
  if (line.length) lines.push(line);

  const lineH = s.size * 1.55;
  doc.fillColor(s.color);
  lines.forEach((l, i) => {
    const width = l.reduce((sum, w) => sum + w.width, 0) + space * (l.length - 1);
    let cx = x + (s.align === 'center' ? (s.width - width) / 2 : s.align === 'right' ? s.width - width : 0);
    const baseline = y + i * lineH + s.size * 1.1;
    for (const w of l) {
      for (const r of w.runs) {
        doc
          .font(fontFor(r))
          .fontSize(s.size)
          .text(r, cx, baseline, { lineBreak: false, baseline: 'alphabetic' });
        cx += measure(r);
      }
      cx += space;
    }
  });
  return y + lines.length * lineH;
}

/** Latin-only text. */
function latin(doc: Doc, text: string, x: number, y: number, s: TextStyle) {
  doc
    .font(s.bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(s.size)
    .fillColor(s.color)
    .text(text, x, y, { width: s.width, align: s.align ?? 'left' });
  return doc.y;
}

/** The largest size from `max` down to `min` that keeps the text on one line. */
function fit(doc: Doc, fontName: string, text: string, max: number, min: number, width: number) {
  doc.font(fontName);
  for (let size = max; size > min; size--) if (doc.fontSize(size).widthOfString(text) <= width) return size;
  return min;
}

export async function renderPoster(p: {
  name: LocalText;
  area: LocalText | null;
  city: LocalText | null;
  inviteUrl: string;
  code: string;
  claimUrl: string;
}): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    info: { Title: `Padosi invite: ${p.name.en}`, Author: 'Padosi' },
  });
  doc.registerFont('hi', HI);
  doc.registerFont('hi-bold', HI_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const nameHi = p.name.hi ?? p.name.en;
  const pick = (t: LocalText | null, hi: boolean) => (t ? (hi ? (t.hi ?? t.en) : t.en) : null);
  const whereEn = [pick(p.area, false), pick(p.city, false)].filter(Boolean).join(', ');
  const whereHi = [pick(p.area, true), pick(p.city, true)].filter(Boolean).join(', ');
  const white = '#ffffff';

  // Top band with the app tile: marigold square, white प.
  doc.rect(0, 0, W, 92).fill(C.brand);
  doc.roundedRect(M, 24, 44, 44, 10).fill(C.marigold);
  doc.font('hi-bold').fontSize(26).fillColor(white).text('प', M, 28, { width: 44, align: 'center' });
  latin(doc, 'Padosi', M + 58, 28, { size: 22, bold: true, color: white, width: 200 });
  mixed(doc, 'पड़ोसी', M + 58, 52, { size: 16, bold: true, color: white, width: 200 });
  latin(doc, 'Your colony, in one app', M, 34, { size: 11, color: white, width: INNER, align: 'right' });
  mixed(doc, 'आपकी कॉलोनी, एक ऐप में', M, 50, { size: 11, color: white, width: INNER, align: 'right' });

  // Headline, each on one line: long names get a smaller size.
  let y = 116;
  const headEn = `${p.name.en} is now on Padosi`;
  const headHi = `${nameHi} अब पड़ोसी पर है`;
  const sizeEn = fit(doc, 'Helvetica-Bold', headEn, 28, 16, INNER);
  y = latin(doc, headEn, M, y, { size: sizeEn, bold: true, color: C.ink, width: INNER, align: 'center' });
  const sizeHi = fit(doc, 'hi-bold', headHi, 24, 14, INNER);
  y = mixed(doc, headHi, M, y + 2, { size: sizeHi, bold: true, color: C.ink, width: INNER, align: 'center' });
  if (whereEn) y = latin(doc, whereEn, M, y, { size: 12, color: C.ink2, width: INNER, align: 'center' });
  if (whereHi && whereHi !== whereEn)
    y = mixed(doc, whereHi, M, y, { size: 12, color: C.ink2, width: INNER, align: 'center' });

  y += 8;
  y = latin(doc, 'Notices from your RWA, power and water updates, and help from verified neighbours.', M, y, {
    size: 11,
    color: C.ink2,
    width: INNER,
    align: 'center',
  });
  y = mixed(doc, 'RWA की सूचनाएं, बिजली-पानी की ख़बर और सत्यापित पड़ोसियों की मदद।', M, y + 1, {
    size: 11,
    color: C.ink2,
    width: INNER,
    align: 'center',
  });
  y += 14;

  // QR card. About 3 modules of white around the code (quiet zone), so phone cameras pick it up quickly.
  const qr = 196;
  const pad = 20;
  const card = qr + 2 * pad + 24;
  const cardH = card + 58;
  const cardX = (W - card) / 2;
  doc.roundedRect(cardX, y, card, cardH, 20).fill(C.brandSubtle);
  doc.roundedRect(cardX + 12, y + 12, card - 24, card - 24, 12).fill(white);
  drawQr(doc, p.inviteUrl, cardX + 12 + pad, y + 12 + pad, qr);
  latin(doc, 'Scan to join', cardX, y + card - 4, {
    size: 16,
    bold: true,
    color: C.brand,
    width: card,
    align: 'center',
  });
  mixed(doc, 'जुड़ने के लिए स्कैन करें', cardX, y + card + 16, {
    size: 15,
    bold: true,
    color: C.brand,
    width: card,
    align: 'center',
  });
  y += cardH + 10;
  y = latin(doc, `Or open ${p.inviteUrl}   |   Code ${p.code}`, M, y, {
    size: 11,
    color: C.ink2,
    width: INNER,
    align: 'center',
  });
  y += 14;

  // Three steps.
  const steps: [string, string][] = [
    ['Scan the QR or open the link', 'QR स्कैन करें या लिंक खोलें'],
    ['Pick your block and flat', 'अपना ब्लॉक और फ़्लैट चुनें'],
    ['Get verified by neighbours or the RWA', 'पड़ोसी या RWA से सत्यापन कराएं'],
  ];
  const gap = 12;
  const colW = (INNER - 2 * gap) / 3;
  const stepH = 106;
  steps.forEach(([en, hi], i) => {
    const x = M + i * (colW + gap);
    doc.roundedRect(x, y, colW, stepH, 14).fill(C.accentSubtle);
    doc.circle(x + 24, y + 22, 11).fill(C.marigold);
    latin(doc, String(i + 1), x + 13, y + 16, {
      size: 12,
      bold: true,
      color: white,
      width: 22,
      align: 'center',
    });
    const after = latin(doc, en, x + 14, y + 40, { size: 11, bold: true, color: C.ink, width: colW - 28 });
    mixed(doc, hi, x + 14, after + 1, { size: 11, color: C.ink2, width: colW - 28 });
  });
  y += stepH + 14;

  // Footer: privacy line, then the RWA claim link at the bottom.
  doc
    .moveTo(M, y)
    .lineTo(W - M, y)
    .lineWidth(1)
    .strokeColor(C.line)
    .stroke();
  y += 8;
  y = latin(
    doc,
    `Only residents of ${p.name.en} can join. Your phone number is never shown to other residents.`,
    M,
    y,
    { size: 9.5, color: C.ink2, width: INNER, align: 'center' },
  );
  mixed(doc, `सिर्फ़ ${nameHi} के निवासी जुड़ सकते हैं। आपका फ़ोन नंबर दूसरे निवासियों को कभी नहीं दिखता।`, M, y + 1, {
    size: 9.5,
    color: C.ink2,
    width: INNER,
    align: 'center',
  });
  const bottom = H - 50;
  latin(doc, `RWA committee? Claim admin access at ${p.claimUrl}`, M, bottom, {
    size: 9.5,
    bold: true,
    color: C.brand,
    width: INNER,
    align: 'center',
  });
  mixed(doc, `RWA समिति के सदस्य हैं? एडमिन एक्सेस के लिए यहां दावा करें: ${p.claimUrl}`, M, bottom + 14, {
    size: 9.5,
    color: C.brand,
    width: INNER,
    align: 'center',
  });

  doc.end();
  return done;
}

/** QR as filled squares: sharp at any print size. Error correction M survives a little dirt or a crease. */
function drawQr(doc: Doc, text: string, x: number, y: number, size: number) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const cell = size / n;
  doc.fillColor(C.ink);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.2, cell + 0.2);
    }
  }
  doc.fill();
}
