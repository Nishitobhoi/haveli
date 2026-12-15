'use strict';
const path = require('path');

// pdfkit is loaded only when a PDF is made, as an ES module: its font library (fontkit) is ES-module only,
// and require() of it fails on Vercel's Node. The literal import('pdfkit') lets Vercel include it in the bundle.
let pdfkit;
const loadPdfkit = async () => (pdfkit ??= (await import('pdfkit')).default);

const INK = '#141311', MUTED = '#6b675f', LINE = '#d9d4c7', ACCENT = '#c8341b', ZEBRA = '#f6f3ec';
const inr = n => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amt = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = d => d ? d.split('-').reverse().join('-') : '';

// ---- mixed-script text
// Helvetica has no Gujarati letters and Noto Sans Gujarati has no Latin letters or digits,
// so text such as "રમેશભાઈ Patel" is split into runs and each run is printed in a font that has it.
const FONT_DIR = path.join(__dirname, 'fonts');
const GUJ = /[\u0A80-\u0AFF\u0964\u0965\u200C\u200D]/;
const fontFor = (guj, bold) => guj ? (bold ? 'Guj-Bold' : 'Guj') : (bold ? 'Helvetica-Bold' : 'Helvetica');

function runs(text) {
  const out = [];
  for (const ch of String(text ?? '')) {
    const last = out[out.length - 1];
    const guj = GUJ.test(ch) || (/\s/.test(ch) && last ? last.guj : false);   // spaces stay with the run they follow
    if (last && last.guj === guj) last.t += ch; else out.push({ t: ch, guj });
  }
  return out;
}

// Width with the same fonts that will print the text (current font size).
function mixedWidth(doc, text, bold) {
  return runs(text).reduce((w, r) => w + doc.font(fontFor(r.guj, bold)).widthOfString(r.t), 0);
}

// Shorten to fit the width, cutting whole letters (so a Gujarati vowel sign is never split off).
function fit(doc, text, width, bold = false) {
  const t = String(text ?? '');
  if (mixedWidth(doc, t, bold) <= width) return t;
  const parts = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(t)].map(x => x.segment);
  while (parts.length > 1 && mixedWidth(doc, parts.join('').trimEnd() + '…', bold) > width) parts.pop();
  return parts.join('').trimEnd() + '…';
}

// Print one line of mixed text; all runs share one baseline so the two fonts line up.
function mixedText(doc, text, x, y, { width, align = 'left', bold = false, size }) {
  doc.fontSize(size);
  const t = fit(doc, text, width, bold);
  let cx = align === 'right' ? x + width - mixedWidth(doc, t, bold) : x;
  const base = y + size * 0.78;
  for (const r of runs(t)) {
    doc.font(fontFor(r.guj, bold)).text(r.t, cx, base, { lineBreak: false, baseline: 'alphabetic' });
    cx += doc.widthOfString(r.t);
  }
}

/**
 * Bank-statement style PDF: header, summary, a full ledger of every entry with a running total,
 * a place-wise summary and the period's expenses. Landscape A4, header repeated on every page.
 */
async function monthlyStatementPdf(stream, { from, to, label, donations, expenses, generatedBy }) {
  const PDFDocument = await loadPdfkit();
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true,
    info: { Title: `Paneli Haveli — Statement ${label}`, Author: 'Paneli Haveli' } });
  doc.registerFont('Guj', path.join(FONT_DIR, 'NotoSansGujarati-Regular.ttf'));
  doc.registerFont('Guj-Bold', path.join(FONT_DIR, 'NotoSansGujarati-Bold.ttf'));
  doc.pipe(stream);
  const L = doc.page.margins.left, W = doc.page.width - L - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 24;

  const total = donations.reduce((s, d) => s + d.amount, 0);
  const expTotal = (expenses || []).reduce((s, e) => s + e.amount, 0);

  // ---- header band
  function header(first) {
    doc.rect(0, 0, doc.page.width, first ? 96 : 40).fill(INK);
    doc.fillColor('#f2efe8').font('Helvetica-Bold').fontSize(first ? 26 : 12).text('PANELI HAVELI', L, first ? 26 : 14, { characterSpacing: 2 });
    if (first) {
      doc.font('Helvetica').fontSize(9).fillColor('#bdb7aa').text('Moti Paneli  ·  Gujarat  ·  India', L, 60);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#f2efe8').text('DONATION STATEMENT', L, 30, { width: W, align: 'right' });
      doc.font('Helvetica').fontSize(9).fillColor('#bdb7aa').text(`Period: ${dmy(from)} to ${dmy(to)}`, L, 50, { width: W, align: 'right' })
        .text(label === `${from} to ${to}` ? `${donations.length} entries` : label, L, 63, { width: W, align: 'right' });
      doc.y = 116;
    } else {
      doc.font('Helvetica').fontSize(8).fillColor('#bdb7aa').text(`Donation Statement · ${label}`, L, 16, { width: W, align: 'right' });
      doc.y = 58;
    }
    doc.fillColor(INK);
  }
  header(true);

  // ---- summary tiles
  const countries = {};
  for (const d of donations) {
    const k = d.country || 'India';
    countries[k] = countries[k] || { count: 0, total: 0 };
    countries[k].count++; countries[k].total += d.amount;
  }
  const tiles = [
    ['TOTAL RECEIVED', inr(total)],
    ['ENTRIES', String(donations.length)],
    ['COUNTRIES', String(Object.keys(countries).length)],
    ['LARGEST ENTRY', inr(donations.reduce((m, d) => Math.max(m, d.amount), 0))],
  ];
  if (expenses) tiles.push(['EXPENSES', inr(expTotal)], ['NET FOR PERIOD', inr(total - expTotal)]);
  const tw = W / tiles.length, ty = doc.y;
  tiles.forEach(([k, v], i) => {
    const x = L + i * tw;
    doc.rect(x, ty, tw - 6, 48).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.font('Helvetica').fontSize(7).fillColor(MUTED).text(k, x + 10, ty + 10, { characterSpacing: 1 });
    doc.fillColor(i === 0 ? ACCENT : INK);
    mixedText(doc, v, x + 10, ty + 24, { width: tw - 26, bold: true, size: 12 });
  });
  doc.y = ty + 66;

  // ---- table helper
  function table(title, cols, rows, opts = {}) {
    const rowH = 17;
    const drawHead = () => {
      let x = L;
      doc.rect(L, doc.y, W, 20).fill('#e9e4d8');
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK);
      const y = doc.y + 7;
      cols.forEach(c => { doc.text(c.h.toUpperCase(), x + 5, y, { width: c.w - 10, align: c.align || 'left', characterSpacing: 0.5, lineBreak: false }); x += c.w; });
      doc.y = y + 13;
    };
    const titleBlock = () => {
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(title, L, doc.y);
      doc.moveDown(0.4);
    };
    if (doc.y + 60 > bottom()) { doc.addPage(); header(false); }
    titleBlock();
    drawHead();
    if (!rows.length) {
      doc.font('Helvetica-Oblique').fontSize(9).fillColor(MUTED).text('No entries in this period.', L + 5, doc.y + 6);
      doc.y += 26; return;
    }
    rows.forEach((r, i) => {
      if (doc.y + rowH > bottom()) { doc.addPage(); header(false); drawHead(); }
      const y = doc.y;
      if (i % 2 === 1) doc.rect(L, y, W, rowH).fill(ZEBRA);
      let x = L;
      doc.fillColor(INK);
      cols.forEach(c => {
        mixedText(doc, c.v(r, i), x + 5, y + 5, { width: c.w - 10, align: c.align, bold: c.bold, size: 8 });
        x += c.w;
      });
      doc.moveTo(L, y + rowH).lineTo(L + W, y + rowH).lineWidth(0.3).strokeColor(LINE).stroke();
      doc.y = y + rowH;
    });
    if (opts.totalLabel) {
      if (doc.y + 22 > bottom()) { doc.addPage(); header(false); }
      const y = doc.y + 2;
      doc.rect(L, y, W, 20).fill(INK);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#f2efe8').text(opts.totalLabel, L + 8, y + 6, { lineBreak: false });
      doc.text(opts.totalValue, L, y + 6, { width: W - 8, align: 'right', lineBreak: false });
      doc.y = y + 32;
    } else {
      doc.y += 22;   // breathing room before the next section's heading
    }
    doc.fillColor(INK);
  }

  // ---- ledger
  let running = 0;
  const place = d => [d.city, d.state, d.country].filter(Boolean).join(', ');
  const ref = d => [d.transaction_ref, d.bank_name, d.account_number ? 'A/c ' + d.account_number : null].filter(Boolean).join(' · ');
  table('Ledger of Receipts', [
    { h: 'Sr', w: 28, v: (r, i) => i + 1 },
    { h: 'Date', w: 58, v: r => dmy(r.date) },
    { h: 'Receipt No', w: 74, v: r => r.receipt_no },
    { h: 'Vaishnav', w: 150, v: r => r.full_name, bold: true },
    { h: 'Place', w: 120, v: place },
    { h: 'Mode', w: 72, v: r => r.mode },
    { h: 'Reference / Bank', w: 126, v: ref },
    { h: 'Amount', w: 64, align: 'right', v: r => amt(r.amount) },
    { h: 'Running Total', w: W - 692, align: 'right', v: r => amt(running += r.amount) },
  ], donations, { totalLabel: `TOTAL RECEIVED  ·  ${donations.length} ENTRIES`, totalValue: inr(total) });

  // ---- place summary
  const cRows = Object.entries(countries).sort((a, b) => b[1].total - a[1].total).map(([country, v]) => ({ country, ...v }));
  table('Summary by Country', [
    { h: 'Country', w: 300, v: r => r.country, bold: true },
    { h: 'Entries', w: 120, align: 'right', v: r => r.count },
    { h: 'Share', w: 120, align: 'right', v: r => total ? (r.total / total * 100).toFixed(1) + '%' : '—' },
    { h: 'Amount', w: W - 540, align: 'right', v: r => inr(r.total) },
  ], cRows);

  // ---- expenses
  if (expenses) {
    table('Expenses in this Period', [
      { h: 'Sr', w: 28, v: (r, i) => i + 1 },
      { h: 'Date', w: 62, v: r => dmy(r.date) },
      { h: 'Head', w: 190, v: r => r.head, bold: true },
      { h: 'Detail', w: 250, v: r => r.detail },
      { h: 'Paid To', w: 150, v: r => r.paid_to || '' },
      { h: 'Amount', w: W - 680, align: 'right', v: r => amt(r.amount) },
    ], expenses, { totalLabel: 'TOTAL EXPENSES', totalValue: inr(expTotal) });
  }

  // ---- page footers
  const range = doc.bufferedPageRange();
  const gen = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - 36 - 8;
    doc.page.margins.bottom = 0; // writing inside the bottom margin must not trigger a new page
    doc.moveTo(L, y - 6).lineTo(L + W, y - 6).lineWidth(0.4).strokeColor(LINE).stroke();
    doc.fillColor(MUTED);
    mixedText(doc, `Generated ${gen} IST by ${generatedBy}  ·  Computer-generated statement`, L, y, { width: W - 80, size: 7 });
    doc.font('Helvetica').fontSize(7).text(`Page ${i + 1} of ${range.count}`, L, y, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
}

module.exports = { monthlyStatementPdf };
