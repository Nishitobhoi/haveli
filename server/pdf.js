'use strict';
const PDFDocument = require('pdfkit');

const INK = '#141311', MUTED = '#6b675f', LINE = '#d9d4c7', ACCENT = '#c8341b', ZEBRA = '#f6f3ec';
const inr = n => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amt = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = d => d ? d.split('-').reverse().join('-') : '';

function fit(doc, text, width) {
  let t = String(text ?? '');
  if (doc.widthOfString(t) <= width) return t;
  while (t.length > 1 && doc.widthOfString(t + '…') > width) t = t.slice(0, -1);
  return t + '…';
}

/**
 * Bank-statement style PDF: header, summary, a full ledger of every entry with a running total,
 * a place-wise summary and the period's expenses. Landscape A4, header repeated on every page.
 */
function monthlyStatementPdf(stream, { from, to, label, donations, expenses, generatedBy }) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true,
    info: { Title: `Paneli Haveli — Statement ${label}`, Author: 'Paneli Haveli' } });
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
    doc.font('Helvetica-Bold').fontSize(12).fillColor(i === 0 ? ACCENT : INK).text(fit(doc, v, tw - 26), x + 10, ty + 24, { lineBreak: false });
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
      doc.font('Helvetica').fontSize(8).fillColor(INK);
      cols.forEach(c => {
        const v = c.v(r, i);
        doc.font(c.bold ? 'Helvetica-Bold' : 'Helvetica');
        doc.text(fit(doc, v, c.w - 10), x + 5, y + 5, { width: c.w - 10, align: c.align || 'left', lineBreak: false });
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
    doc.font('Helvetica').fontSize(7).fillColor(MUTED)
      .text(`Generated ${gen} IST by ${generatedBy}  ·  Computer-generated statement`, L, y, { lineBreak: false })
      .text(`Page ${i + 1} of ${range.count}`, L, y, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
}

module.exports = { monthlyStatementPdf };
