'use strict';
/* Paneli Haveli — seva records app (admin + vaishnav) */

// ---------------- utilities ----------------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const inrC = n => { n = Number(n || 0); const a = Math.abs(n);
  if (a >= 1e7) return '₹' + (n / 1e7).toFixed(a >= 1e8 ? 0 : 1).replace(/\.0$/, '') + ' Cr';
  if (a >= 1e5) return '₹' + (n / 1e5).toFixed(a >= 1e6 ? 0 : 1).replace(/\.0$/, '') + ' L';
  if (a >= 1e3) return '₹' + (n / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return '₹' + Math.round(n); };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = d => { if (!d) return '—'; const [y, m, dd] = d.slice(0, 10).split('-'); return `${dd} ${MONTHS[+m - 1]} ${y}`; };
const monthLabel = m => { const [y, mm] = m.split('-'); return `${MONTHS[+mm - 1]} ${y}`; };
const ist = s => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const thisMonth = () => todayISO().slice(0, 7);
const daysTo = d => Math.round((new Date(d + 'T00:00:00') - new Date(todayISO() + 'T00:00:00')) / 864e5);
const place = r => [r.city, r.state, r.country].filter(Boolean).join(', ');

async function api(path, opts = {}) {
  const o = { headers: {}, ...opts };
  if (o.body && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers['Content-Type'] = 'application/json'; }
  const r = await fetch('/api' + path, o);
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  const hv = Number(r.headers.get('X-Data-Version'));
  if (hv && LIVE.seen !== null && hv === LIVE.seen + 1) LIVE.seen = hv;   // our own save: the page reloads itself
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
let toastT;
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast on' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => t.className = 'toast', 2800);
}
function openDrawer(title, html) {
  $('#dTitle').textContent = title; $('#dBody').innerHTML = html;
  $('#drawer').classList.add('on'); $('#scrim').classList.add('on');
  return $('#dBody');
}
function closeDrawer() { $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on'); $('#side').classList.remove('on'); }
$('#dClose').onclick = closeDrawer; $('#scrim').onclick = closeDrawer;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });
const formData = f => Object.fromEntries(new FormData(f).entries());

// ---------------- constants ----------------
const MODES = ['Bank Transfer', 'UPI', 'NEFT / RTGS', 'Cheque', 'Cash', 'Demand Draft', 'Online / Card', 'Foreign Remittance', 'Other'];
const PURPOSES = ['General Seva', 'Haveli Construction', 'Bhog', 'Shringar & Vastra', 'Festival / Utsav', 'Annakut', 'Gau Seva', 'Kirtan', 'Other'];
const CURRENCIES = ['USD', 'GBP', 'EUR', 'CAD', 'AUD', 'NZD', 'AED', 'SGD', 'HKD', 'KES', 'UGX', 'TZS', 'ZAR', 'OMR', 'QAR', 'KWD', 'BHD', 'SAR', 'JPY', 'CHF'];
const COUNTRIES = ['India', 'United Kingdom', 'United States', 'Canada', 'Australia', 'New Zealand', 'United Arab Emirates', 'Kenya', 'Uganda', 'Tanzania', 'South Africa', 'Singapore', 'Hong Kong', 'Oman', 'Qatar', 'Kuwait', 'Bahrain', 'Saudi Arabia', 'Germany', 'France', 'Netherlands', 'Belgium', 'Portugal', 'Japan', 'Malaysia', 'Fiji', 'Mauritius', 'Other'];
const EXP_CATS = ['Construction', 'Building Material', 'Labour', 'Bhog Samagri', 'Shringar & Vastra', 'Electricity & Water', 'Salaries', 'Maintenance', 'Utsav', 'Administration', 'Other'];
const opts = (arr, sel) => arr.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
const dl = (id, arr) => `<datalist id="${id}">${arr.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;

// ---------------- navigation ----------------
let ME = null;
const NAV = [
  { grp: 'Overview' },
  { k: 'dashboard', n: 'Dashboard' },
  { k: 'revenue', n: 'Revenue', admin: true },
  { grp: 'Seva records' },
  { k: 'donations', n: 'Donations & History' },
  { k: 'new', n: 'New Entry' },
  { k: 'places', n: 'Country-wise' },
  { k: 'accounts', n: 'Accounts' },
  { k: 'expenses', n: 'Haveli Expenses', admin: true },
  { k: 'festivals', n: 'Festivals' },
  { grp: 'Reports', admin: true },
  { k: 'statements', n: 'Statements (PDF)', admin: true },
  { grp: 'Administration', admin: true },
  { k: 'users', n: 'Logins', admin: true },
  { k: 'activity', n: 'Activity Log', admin: true },
  { k: 'archive', n: 'Deleted Archive', admin: true },
  { grp: 'Account' },
  { k: 'settings', n: 'My Account' },
];
const isAdmin = () => ME && ME.role === 'admin';
function buildNav() {
  let i = 0;
  $('#nav').innerHTML = NAV.filter(x => !x.admin || isAdmin()).map(x => x.grp ? `<p class="grp">${x.grp}</p>`
    : `<a href="#/${x.k}" data-k="${x.k}"><span>${String(++i).padStart(2, '0')}</span>${x.n}</a>`).join('');
}
function head(title, crumb, actions = '') {
  $('#title').textContent = title; $('#crumb').textContent = crumb || 'Paneli Haveli';
  $('#actions').innerHTML = actions; document.title = `${title} — Paneli Haveli`;
}
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [path, qs] = h.split('?');
  const [k, arg] = path.split('/');
  return { k, arg, q: Object.fromEntries(new URLSearchParams(qs || '')) };
}
async function route() {
  closeDrawer();
  const id = ++LIVE.route; LIVE.refresh = null;
  const { k, arg, q } = parseHash();
  const page = PAGES[k];
  const navItem = NAV.find(n => n.k === k);
  if (!page || (navItem && navItem.admin && !isAdmin()) || (PAGES[k].admin && !isAdmin())) { location.hash = '#/dashboard'; return; }
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.k === (k === 'edit' ? 'donations' : k)));
  $('#page').innerHTML = '<div class="loading">Loading…</div>';
  try {
    const reload = await page(arg, q);
    window.scrollTo(0, 0);
    if (id === LIVE.route && !NO_LIVE.has(k)) {
      // Pages with filters return their own loader (keeps filters and page number); others are redrawn.
      LIVE.refresh = typeof reload === 'function' ? reload : () => redraw(page, arg, q);
      if (LIVE.latest !== null) LIVE.seen = LIVE.latest;   // just loaded: up to date
    }
  }
  catch (e) { $('#page').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
}

// ---------------- live updates ----------------
// Every few seconds (only while this tab is visible) ask the server for its change counter.
// When someone else has saved something, reload the open page's data in place — but never while
// a drawer or form is open or being typed in; then wait and try again on the next tick.
const LIVE = { seen: null, latest: null, refresh: null, route: 0, busy: false };
const NO_LIVE = new Set(['new', 'edit', 'settings']);   // whole-page forms: never reloaded under the user
async function redraw(page, arg, q) {
  const y = window.scrollY;
  await page(arg, q);
  window.scrollTo(0, y);
}
function userIsBusy() {
  if ($('#drawer').classList.contains('on')) return true;
  const a = document.activeElement;
  if (a && a.closest('#page') && a.closest('form') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
  return $$('#page form').some(f => f.dataset.dirty);
}
document.addEventListener('input', e => { const f = e.target.closest && e.target.closest('#page form'); if (f) f.dataset.dirty = '1'; });
async function poll() {
  if (document.hidden || !ME || LIVE.busy) return;
  LIVE.busy = true;
  try {
    const r = await fetch('/api/version', { cache: 'no-store' });
    if (r.status === 401) { location.href = '/login'; return; }
    if (!r.ok) return;
    const v = (await r.json()).v;
    LIVE.latest = v;
    if (LIVE.seen === null) { LIVE.seen = v; return; }
    if (v === LIVE.seen || !LIVE.refresh || userIsBusy()) return;
    const id = LIVE.route;
    await LIVE.refresh();
    if (id !== LIVE.route) { route(); return; }   // the user moved to another page meanwhile
    LIVE.seen = v;
  } catch { /* offline for a moment: try again on the next tick */ }
  finally { LIVE.busy = false; }
}
setInterval(poll, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------------- chart: monthly donations vs expenses ----------------
function monthChart(el, months, { showExpenses = true, height = 260 } = {}) {
  const W = 760, H = height, pl = 58, pr = 8, pt = 12, pb = 30;
  const series = [{ k: 'donations', n: 'Donations received', c: 'var(--s-in)' }];
  if (showExpenses) series.push({ k: 'expenses', n: 'Expenses', c: 'var(--s-out)' });
  const max = Math.max(1, ...months.flatMap(m => series.map(s => m[s.k])));
  const mag = Math.pow(10, Math.floor(Math.log10(max)));
  const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(s => max / s <= 4) || mag * 10;
  const top = Math.ceil(max / step) * step;
  const pw = W - pl - pr, ph = H - pt - pb, gw = pw / months.length;
  const bw = Math.min(18, (gw - 14) / series.length);
  const y = v => pt + ph - (v / top) * ph;
  const barPath = (x, v) => { const h = Math.max(0, ph - (y(v) - pt)), r = Math.min(4, h, bw / 2), y0 = pt + ph, yt = y0 - h;
    return h <= 0 ? '' : `M${x},${y0}V${yt + r}Q${x},${yt} ${x + r},${yt}H${x + bw - r}Q${x + bw},${yt} ${x + bw},${yt + r}V${y0}Z`; };
  let svg = '';
  for (let v = 0; v <= top + 1e-9; v += step)
    svg += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? 'rgba(20,19,17,.35)' : 'rgba(20,19,17,.08)'}"/>
            <text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#6b675f" font-family="JetBrains Mono">${inrC(v)}</text>`;
  months.forEach((m, i) => {
    const gx = pl + i * gw, total = series.length * bw + (series.length - 1) * 2, x0 = gx + (gw - total) / 2;
    series.forEach((s, j) => { svg += `<path d="${barPath(x0 + j * (bw + 2), m[s.k])}" fill="${s.c}"/>`; });
    const [yy, mm] = m.month.split('-');
    svg += `<text x="${gx + gw / 2}" y="${H - 10}" text-anchor="middle" font-size="11" fill="#6b675f">${MONTHS[+mm - 1]}${mm === '01' || i === 0 ? ` ’${yy.slice(2)}` : ''}</text>`;
    svg += `<rect class="hit" data-i="${i}" x="${gx}" y="${pt}" width="${gw}" height="${ph}" fill="transparent"/>`;
  });
  el.innerHTML = `<div class="card-h" style="margin-bottom:8px"><div class="legend">${series.map(s => `<span><i style="background:${s.c}"></i>${s.n}</span>`).join('')}</div>
     <button class="toggle-tbl" type="button">Show as table</button></div>
     <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly donations${showExpenses ? ' and expenses' : ''}, last ${months.length} months">${svg}</svg><div class="tip"></div></div>
     <div class="tbl-wrap hidden" style="margin-top:12px"><table><thead><tr><th>Month</th><th class="r">Entries</th>${series.map(s => `<th class="r">${s.n}</th>`).join('')}${showExpenses ? '<th class="r">Net</th>' : ''}</tr></thead>
     <tbody>${months.slice().reverse().map(m => `<tr><td>${monthLabel(m.month)}</td><td class="r num">${m.count}</td>${series.map(s => `<td class="r num">${inr(m[s.k])}</td>`).join('')}${showExpenses ? `<td class="r num">${inr(m.donations - m.expenses)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
  const tip = $('.tip', el), svgEl = $('svg', el), chart = $('.chart', el);
  $('.toggle-tbl', el).onclick = e => { const t = $('.tbl-wrap', el); t.classList.toggle('hidden'); e.target.textContent = t.classList.contains('hidden') ? 'Show as table' : 'Hide table'; };
  $$('.hit', el).forEach(r => {
    r.addEventListener('mouseenter', () => {
      const m = months[r.dataset.i], sc = svgEl.getBoundingClientRect().width / W;
      $$('.hit', el).forEach(h => h.setAttribute('fill', 'transparent'));
      r.setAttribute('fill', 'rgba(20,19,17,.04)');
      tip.innerHTML = `<b>${monthLabel(m.month)}</b>${series.map(s => `<div class="row"><span><i style="background:${s.c}"></i>${s.n}</span><b>${inr(m[s.k])}</b></div>`).join('')}
        <div class="row"><span style="color:#a9a396">${m.count} entries</span>${showExpenses ? `<span style="color:#a9a396">Net ${inr(m.donations - m.expenses)}</span>` : ''}</div>`;
      const gx = (pl + (+r.dataset.i + 0.5) * gw) * sc;
      tip.style.left = Math.min(Math.max(gx, 110), chart.clientWidth - 110) + 'px';
      tip.style.top = (y(Math.max(...series.map(s => m[s.k]))) * sc - 8) + 'px';
      tip.style.opacity = 1;
    });
  });
  svgEl.addEventListener('mouseleave', () => { tip.style.opacity = 0; $$('.hit', el).forEach(h => h.setAttribute('fill', 'transparent')); });
}

function deltaBadge(cur, prev) {
  if (!prev && !cur) return '<span class="delta flat">No entries yet</span>';
  if (!prev) return '<span class="delta up">▲ New this month</span>';
  const p = (cur - prev) / prev * 100;
  if (Math.abs(p) < 0.5) return '<span class="delta flat">● Same as last month</span>';
  return p > 0 ? `<span class="delta up">▲ ${p.toFixed(0)}% more than last month</span>` : `<span class="delta down">▼ ${Math.abs(p).toFixed(0)}% less than last month</span>`;
}

function festivalList(rows, { empty = 'No upcoming festivals have been added yet.' } = {}) {
  if (!rows.length) return `<div class="empty">${empty}<br><a class="link" href="#/festivals">Add festivals →</a></div>`;
  return `<div class="list">${rows.map(f => {
    const [, m, d] = f.date.split('-'); const dt = daysTo(f.date);
    return `<a class="li" href="#/festivals/${f.id}"><span class="datebox"><b>${+d}</b><small>${MONTHS[+m - 1]}</small></span>
      <span><span class="t">${esc(f.name)}</span><span class="sub" style="display:block">${f.responsible_person ? 'Responsibility: ' + esc(f.responsible_person) : 'Responsibility not assigned'}${f.spent ? ' · Spent ' + inr(f.spent) : ''}</span></span>
      <span class="badge ${dt <= 7 ? 'red' : ''}">${dt === 0 ? 'Today' : dt < 0 ? 'Ongoing' : dt === 1 ? 'Tomorrow' : 'In ' + dt + ' days'}</span></a>`;
  }).join('')}</div>`;
}

// ---------------- pages ----------------
const PAGES = {};

PAGES.dashboard = async () => {
  head('Dashboard', `Jai Shri Krishna, ${ME.name}`, `<a class="btn btn-solid" href="#/new">+ New Entry</a>`);
  const d = await api('/dashboard');
  const recent = d.recent.length ? `<div class="tbl-wrap" style="border:0"><table><thead><tr><th>Date</th><th>Vaishnav</th><th>From</th><th class="r">Amount</th></tr></thead><tbody>${d.recent.map(r => `
      <tr class="click" data-id="${r.id}"><td class="num">${dmy(r.date)}<span class="sub">${esc(r.receipt_no)}</span></td><td>${esc(r.full_name)}<span class="sub">${esc(r.mode)}</span></td><td>${esc(place(r))}</td><td class="r num"><b>${inr(r.amount)}</b></td></tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">No entries yet. <a class="link" href="#/new">Make the first entry →</a></div>`;
  let html = '';
  if (d.money) {
    const m = d.money;
    html += `<div class="grid g4">
      <div class="tile dark"><span class="mono">Received · all time</span><span class="v num">${inrC(m.allTime)}</span><span class="s">${inr(m.allTime)} from ${m.allTimeCount} entries</span></div>
      <div class="tile"><span class="mono">Received · ${MONTHS[new Date().getMonth()]}</span><span class="v num">${inrC(m.thisMonth)}</span><span class="s">${deltaBadge(m.thisMonth, m.lastMonth)}</span></div>
      <div class="tile"><span class="mono">Spent · ${MONTHS[new Date().getMonth()]}</span><span class="v num">${inrC(m.expensesThisMonth)}</span><span class="s">Haveli + festival expenses</span></div>
      <div class="tile"><span class="mono">Balance</span><span class="v num" style="color:${m.balance < 0 ? 'var(--accent)' : 'inherit'}">${inrC(m.balance)}</span><span class="s">Received − all expenses</span></div>
    </div>
    <div class="card"><div class="card-h"><h2>Last 12 months</h2><a class="link" href="#/revenue">Revenue details →</a></div><div id="chart"></div></div>`;
  } else {
    html += `<div class="grid g4">
      <div class="tile dark"><span class="mono">Entries this month</span><span class="v num">${d.counts.entriesThisMonth}</span><span class="s">New donation entries</span></div>
      <div class="tile"><span class="mono">Accounts</span><span class="v num">${d.counts.accounts}</span><span class="s">Vaishnav accounts</span></div>
      <div class="tile"><span class="mono">Countries</span><span class="v num">${d.counts.countries}</span><span class="s">Places donations came from</span></div>
      <div class="tile"><span class="mono">Upcoming festivals</span><span class="v num">${d.counts.festivals}</span><span class="s">On the calendar</span></div>
    </div>`;
  }
  html += `<div class="grid g-main">
    <div class="card"><div class="card-h"><h2>Latest entries</h2><a class="link" href="#/donations">All entries →</a></div>${recent}</div>
    <div class="card"><div class="card-h"><h2>Upcoming festivals</h2><a class="link" href="#/festivals">Manage →</a></div>${festivalList(d.upcoming)}</div>
  </div>`;
  $('#page').innerHTML = html;
  if (d.months) monthChart($('#chart'), d.months);
  $$('tr[data-id]').forEach(tr => tr.onclick = () => showDonation(tr.dataset.id));
};

PAGES.revenue = async () => {
  head('Revenue', 'Money received and spent', `<a class="btn btn-ghost" href="#/statements">Statements (PDF)</a>`);
  const [r, d] = await Promise.all([api('/reports/revenue?months=12'), api('/dashboard')]);
  const m = d.money, yr = String(new Date().getFullYear());
  const thisYear = r.years.find(y => y.y === yr) || { s: 0, c: 0 };
  const active = r.months.filter(x => x.donations > 0);
  const avg = active.length ? active.reduce((s, x) => s + x.donations, 0) / active.length : 0;
  const best = r.months.reduce((b, x) => x.donations > (b?.donations || 0) ? x : b, null);
  const sumTbl = (rows, key, label) => {
    const tot = rows.reduce((s, x) => s + x.s, 0) || 1;
    return rows.length ? `<table><thead><tr><th>${label}</th><th class="r">Entries</th><th>Share</th><th class="r">Amount</th></tr></thead><tbody>${rows.map(x => `
      <tr><td>${esc(x[key])}</td><td class="r num">${x.c}</td><td style="width:30%"><div class="hbar"><i style="width:${(x.s / tot * 100).toFixed(1)}%"></i></div></td><td class="r num">${inr(x.s)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Nothing recorded yet.</div>';
  };
  $('#page').innerHTML = `
    <div class="grid g4">
      <div class="tile dark"><span class="mono">All time</span><span class="v num">${inrC(m.allTime)}</span><span class="s">${inr(m.allTime)}</span></div>
      <div class="tile"><span class="mono">Year ${yr}</span><span class="v num">${inrC(thisYear.s)}</span><span class="s">${thisYear.c} entries</span></div>
      <div class="tile"><span class="mono">This month</span><span class="v num">${inrC(m.thisMonth)}</span><span class="s">${deltaBadge(m.thisMonth, m.lastMonth)}</span></div>
      <div class="tile"><span class="mono">Monthly average</span><span class="v num">${inrC(avg)}</span><span class="s">${best ? 'Best: ' + monthLabel(best.month) + ' · ' + inrC(best.donations) : 'Across active months'}</span></div>
    </div>
    <div class="card"><div class="card-h"><h2>Received vs spent · last 12 months</h2><span class="mono">Hover a month for details</span></div><div id="chart"></div></div>
    <div class="card"><div class="card-h"><h2>Month by month</h2><span class="mono">More or less than the month before</span></div>
      <div class="tbl-wrap"><table><thead><tr><th>Month</th><th class="r">Entries</th><th class="r">Received</th><th>Change</th><th class="r">Expenses</th><th class="r">Net</th><th></th></tr></thead><tbody>
      ${r.months.map((x, i) => ({ x, prev: r.months[i - 1] })).reverse().map(({ x, prev }) => `<tr><td>${monthLabel(x.month)}</td><td class="r num">${x.count}</td><td class="r num"><b>${inr(x.donations)}</b></td>
        <td>${prev ? deltaBadge(x.donations, prev.donations).replace(/ than last month/, '') : ''}</td><td class="r num">${inr(x.expenses)}</td>
        <td class="r num" style="color:${x.donations - x.expenses < 0 ? 'var(--accent)' : 'inherit'}">${inr(x.donations - x.expenses)}</td>
        <td class="r"><a class="link" href="/api/statements/pdf?month=${x.month}">PDF</a></td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>By payment mode</h2></div><div class="tbl-wrap">${sumTbl(r.byMode, 'mode', 'Mode')}</div></div>
      <div class="card"><div class="card-h"><h2>By purpose</h2></div><div class="tbl-wrap">${sumTbl(r.byPurpose, 'purpose', 'Purpose')}</div></div>
      <div class="card"><div class="card-h"><h2>Top 10 contributors</h2><a class="link" href="#/accounts">All accounts →</a></div><div class="tbl-wrap">${r.topDonors.length ? `<table><thead><tr><th>#</th><th>Vaishnav</th><th class="r">Entries</th><th class="r">Total</th></tr></thead><tbody>${r.topDonors.map((x, i) => `<tr><td class="num muted">${i + 1}</td><td>${esc(x.full_name)}<span class="sub">${esc([x.city, x.country].filter(Boolean).join(', '))}</span></td><td class="r num">${x.c}</td><td class="r num"><b>${inr(x.s)}</b></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing recorded yet.</div>'}</div></div>
      <div class="card"><div class="card-h"><h2>Haveli expenses by head</h2><a class="link" href="#/expenses">Expenses →</a></div><div class="tbl-wrap">${sumTbl(r.byCategory, 'category', 'Head')}</div></div>
    </div>
    <div class="card"><div class="card-h"><h2>Year by year</h2></div><div class="tbl-wrap">${r.years.length ? `<table><thead><tr><th>Year</th><th class="r">Entries</th><th class="r">Received</th></tr></thead><tbody>${r.years.map(y => `<tr><td>${y.y}</td><td class="r num">${y.c}</td><td class="r num"><b>${inr(y.s)}</b></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing recorded yet.</div>'}</div></div>`;
  monthChart($('#chart'), r.months, { height: 300 });
};

// ----- donations list / history
PAGES.donations = async (arg, q) => {
  head('Donations & History', 'Every entry, from the first to the latest',
    `${isAdmin() ? `<a class="btn btn-ghost" id="csv" href="#">Export CSV</a>` : ''}<a class="btn btn-solid" href="#/new">+ New Entry</a>`);
  const st = { q: q.q || '', month: q.month || '', from: q.from || '', to: q.to || '', country: q.country || '', mode: q.mode || '', page: 1 };
  $('#page').innerHTML = `
    <div class="filters">
      <label class="f grow"><span>Search</span><input class="inp" id="fq" placeholder="Name, receipt no, reference, city, account no…" value="${esc(st.q)}"></label>
      <label class="f"><span>Month</span><input class="inp" type="month" id="fm" value="${esc(st.month)}"></label>
      <label class="f"><span>From</span><input class="inp" type="date" id="ff" value="${esc(st.from)}"></label>
      <label class="f"><span>To</span><input class="inp" type="date" id="ft" value="${esc(st.to)}"></label>
      <label class="f"><span>Country</span><input class="inp" id="fc" list="dlC" placeholder="All" value="${esc(st.country)}">${dl('dlC', COUNTRIES)}</label>
      <label class="f"><span>Mode</span><select class="inp" id="fmo"><option value="">All</option>${opts(MODES, st.mode)}</select></label>
      <button class="btn btn-ghost btn-sm" id="fclear" style="margin-bottom:3px">Clear</button>
    </div>
    <div id="sum" class="note"></div>
    <div class="tbl-wrap" id="tbl"></div>
    <div class="pager" id="pager"></div>`;
  const load = async () => {
    const p = new URLSearchParams(Object.entries(st).filter(([, v]) => v !== '' && v !== null));
    p.set('limit', 50);
    const r = await api('/donations?' + p);
    $('#sum').innerHTML = `<b>${r.count}</b> ${r.count === 1 ? 'entry' : 'entries'} · Total <b>${inr(r.total)}</b>${st.month ? ' · ' + monthLabel(st.month) : ''}${st.country ? ' · ' + esc(st.country) : ''}`;
    $('#tbl').innerHTML = r.rows.length ? `<table><thead><tr><th>Date</th><th>Receipt</th><th>Vaishnav</th><th>From</th><th>Mode / Ref</th><th>Purpose</th><th class="r">Amount</th>${isAdmin() ? '<th class="r">Actions</th>' : ''}</tr></thead><tbody>
      ${r.rows.map(x => `<tr class="click" data-id="${x.id}"><td class="num" style="white-space:nowrap">${dmy(x.date)}</td><td class="num" style="white-space:nowrap">${esc(x.receipt_no)}</td>
        <td><b style="font-weight:500">${esc(x.full_name)}</b>${x.account_number ? `<span class="sub">A/c ${esc(x.account_number)}</span>` : ''}</td>
        <td>${esc(place(x))}</td><td>${esc(x.mode)}${x.transaction_ref ? `<span class="sub">${esc(x.transaction_ref)}</span>` : ''}</td>
        <td>${x.purpose ? esc(x.purpose) : '<span class="muted">—</span>'}${x.festival_name ? `<span class="sub">${esc(x.festival_name)}</span>` : ''}</td>
        <td class="r num"><b>${inr(x.amount)}</b>${x.foreign_amount ? `<span class="sub">${esc(x.foreign_currency || '')} ${Number(x.foreign_amount).toLocaleString('en-IN')}</span>` : ''}</td>
        ${isAdmin() ? `<td class="r" style="white-space:nowrap"><a class="btn btn-ghost btn-sm" href="#/edit/${x.id}" data-stop>Edit</a> <button class="btn btn-danger btn-sm" data-del="${x.id}" data-stop>Delete</button></td>` : ''}</tr>`).join('')}
      </tbody></table>` : '<div class="empty">No entries match these filters.</div>';
    const pages = Math.max(1, Math.ceil(r.count / r.limit));
    $('#pager').innerHTML = `<span>Page ${r.page} of ${pages}</span><span style="display:flex;gap:6px"><button class="btn btn-ghost btn-sm" id="pp" ${r.page <= 1 ? 'disabled' : ''}>← Newer</button><button class="btn btn-ghost btn-sm" id="pn" ${r.page >= pages ? 'disabled' : ''}>Older →</button></span>`;
    $('#pp').onclick = () => { st.page--; load(); }; $('#pn').onclick = () => { st.page++; load(); };
    $$('#tbl tr[data-id]').forEach(tr => tr.onclick = e => { if (!e.target.closest('[data-stop]')) showDonation(tr.dataset.id); });
    $$('#tbl [data-del]').forEach(b => b.onclick = () => deleteDonation(b.dataset.del, load));
  };
  let t;
  const bind = (id, key, ev = 'change') => $(id).addEventListener(ev, e => { clearTimeout(t); t = setTimeout(() => { st[key] = e.target.value.trim(); st.page = 1; if (key === 'month' && st.month) { st.from = st.to = ''; $('#ff').value = $('#ft').value = ''; } load(); }, ev === 'input' ? 300 : 0); });
  bind('#fq', 'q', 'input'); bind('#fm', 'month'); bind('#ff', 'from'); bind('#ft', 'to'); bind('#fc', 'country'); bind('#fmo', 'mode');
  $('#fclear').onclick = () => { location.hash = '#/donations'; if (parseHash().k === 'donations') route(); };
  if ($('#csv')) $('#csv').onclick = e => { e.preventDefault(); const p = new URLSearchParams(Object.entries(st).filter(([k, v]) => v && k !== 'page')); location.href = '/api/export/donations.csv?' + p; };
  await load();
  return load;
};

async function showDonation(id) {
  const x = await api('/donations/' + id);
  const row = (k, v) => v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '';
  const b = openDrawer('Entry ' + x.receipt_no, `
    <div><span class="mono muted">${dmy(x.date)} · ${esc(x.mode)}</span><div class="big-amt num" style="margin-top:6px">${inr(x.amount)}</div>
    ${x.foreign_amount ? `<p class="muted">${esc(x.foreign_currency || '')} ${Number(x.foreign_amount).toLocaleString('en-IN')} received from abroad</p>` : ''}</div>
    <div class="card"><dl class="kv">${row('Vaishnav', x.full_name)}${row('From', place(x))}${row('Purpose', x.purpose)}${row('Festival', x.festival_name)}${row('Reference', x.transaction_ref)}</dl></div>
    <div class="card"><p class="mono muted" style="margin-bottom:10px">Bank details</p><dl class="kv">${row('Bank', x.bank_name)}${row('Account holder', x.account_holder)}${row('Account number', x.account_number)}${row('IFSC', x.ifsc)}${row('SWIFT', x.swift)}${row('Branch', x.branch)}</dl>
      ${!x.bank_name && !x.account_number ? '<p class="muted">No bank details recorded.</p>' : ''}</div>
    ${x.notes ? `<div class="note">${esc(x.notes)}</div>` : ''}
    <p class="muted" style="font-size:13px">Entered by ${esc(x.entered_by || '—')} on ${ist(x.created_at)}${x.updated_at ? ` · last edited ${ist(x.updated_at)}` : ''}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-ghost" href="#/accounts?open=${x.donor_id}">View account</a>
    ${isAdmin() ? `<a class="btn btn-solid" href="#/edit/${x.id}">Edit</a><button class="btn btn-danger" id="dDel">Delete entry</button>` : ''}</div>`);
  if (isAdmin()) $('#dDel', b).onclick = () => deleteDonation(x.id, () => { closeDrawer(); route(); });
}
async function deleteDonation(id, after) {
  if (!confirm('Delete this entry? It will be hidden from all lists, totals and statements. (An admin can restore it later from the Deleted Archive.)')) return;
  const reason = prompt('Reason for deleting (optional):', '');
  if (reason === null) return;
  try { await api('/donations/' + id, { method: 'DELETE', body: { reason } }); toast('Entry deleted'); after && after(); }
  catch (e) { toast(e.message, true); }
}

// ----- new / edit entry
PAGES.new = (arg, q) => entryForm(null, q);
PAGES.edit = arg => entryForm(arg);
PAGES.edit.admin = true;
async function entryForm(editId, q = {}) {
  const editing = !!editId;
  head(editing ? 'Edit Entry' : 'New Entry', editing ? 'Correct an existing entry' : 'Record money received', `<a class="btn btn-ghost" href="#/donations">Cancel</a>`);
  const [fests, next, cur] = await Promise.all([api('/festivals'), editing ? null : api('/donations/next-receipt'), editing ? api('/donations/' + editId) : null]);
  const v = cur || { date: todayISO(), receipt_no: next.receipt_no, mode: 'Bank Transfer', country: 'India' };
  let donor = cur ? { id: cur.donor_id, full_name: cur.full_name } : null;
  let mode = 'existing';
  const f = (name, label, attrs = '', cls = '') => `<label class="fld ${cls}"><span>${label}</span><input class="inp" name="${name}" value="${esc(v[name] ?? '')}" ${attrs}></label>`;
  $('#page').innerHTML = `<form class="form" id="ef" novalidate autocomplete="off">
    <div class="fs"><div class="fs-h"><span class="mono">01</span><h3>Vaishnav</h3><p>Who sent the money</p></div>
      <div id="who"></div></div>
    <div class="fs"><div class="fs-h"><span class="mono">02</span><h3>Amount &amp; receipt</h3><p>Amount is recorded in Indian Rupees</p></div>
      <div class="fields">
        ${f('receipt_no', 'Receipt number <i>*</i>', 'required')}
        ${f('date', 'Date received <i>*</i>', 'type="date" required')}
        ${f('amount', 'Amount (₹ INR) <i>*</i>', 'type="number" min="1" step="0.01" required inputmode="decimal"')}
        <label class="fld"><span>Payment mode</span><select class="inp" name="mode">${opts(MODES, v.mode)}</select></label>
        ${f('transaction_ref', 'Transaction / UTR / cheque no.')}
        <label class="fld"><span>Purpose</span><input class="inp" name="purpose" list="dlP" value="${esc(v.purpose ?? '')}" placeholder="General Seva">${dl('dlP', PURPOSES)}</label>
        <label class="fld"><span>Foreign currency (if sent from abroad)</span><input class="inp" name="foreign_currency" list="dlCur" value="${esc(v.foreign_currency ?? '')}" placeholder="e.g. GBP">${dl('dlCur', CURRENCIES)}</label>
        ${f('foreign_amount', 'Amount in that currency', 'type="number" min="0" step="0.01"')}
        <label class="fld"><span>For festival (optional)</span><select class="inp" name="festival_id"><option value="">—</option>${fests.map(x => `<option value="${x.id}" ${x.id == v.festival_id ? 'selected' : ''}>${esc(x.name)} · ${dmy(x.date)}</option>`).join('')}</select></label>
      </div></div>
    <div class="fs"><div class="fs-h"><span class="mono">03</span><h3>Sent from</h3><p>Used for the country-wise report</p></div>
      <div class="fields">${f('city', 'City / village')}${f('state', 'State / region')}
        <label class="fld"><span>Country <i>*</i></span><input class="inp" name="country" list="dlC2" value="${esc(v.country ?? 'India')}" required>${dl('dlC2', COUNTRIES)}</label></div></div>
    <div class="fs"><div class="fs-h"><span class="mono">04</span><h3>Bank details</h3><p>The account the money came from</p></div>
      <div class="fields">${f('bank_name', 'Bank name')}${f('account_holder', 'Account holder name')}${f('account_number', 'Account number')}
        ${f('ifsc', 'IFSC code', 'style="text-transform:uppercase"')}${f('swift', 'SWIFT / IBAN (foreign)', 'style="text-transform:uppercase"')}${f('branch', 'Branch')}</div></div>
    <div class="fs"><div class="fs-h"><span class="mono">05</span><h3>Notes</h3></div>
      <textarea class="inp" name="notes" rows="3" placeholder="Anything else to remember about this entry">${esc(v.notes ?? '')}</textarea></div>
    <p class="err" id="ferr"></p>
    <div class="form-actions"><a class="btn btn-ghost" href="#/donations">Cancel</a>${editing ? '' : '<button class="btn btn-ghost" type="submit" data-again="1">Save &amp; add another</button>'}<button class="btn btn-accent" type="submit">${editing ? 'Save changes' : 'Save entry'}</button></div>
  </form>`;
  const form = $('#ef');
  // Place and bank fields always follow the chosen account, so one vaishnav's details never stay on another's entry.
  const fillFromDonor = d => {
    for (const k of ['city', 'state', 'country', 'bank_name', 'account_holder', 'account_number', 'ifsc', 'swift', 'branch'])
      form[k].value = d[k] || (k === 'country' ? 'India' : '');
  };
  const clearDonorFields = () => fillFromDonor({});
  const renderWho = () => {
    const w = $('#who');
    if (editing) { w.innerHTML = `<div class="picked"><div><b>${esc(donor.full_name)}</b></div><span class="muted mono">Account #${donor.id}</span></div>`; return; }
    w.innerHTML = `<div class="seg" style="margin-bottom:14px"><button type="button" data-m="existing" class="${mode === 'existing' ? 'on' : ''}">Existing account</button><button type="button" data-m="new" class="${mode === 'new' ? 'on' : ''}">New vaishnav</button></div>
      ${mode === 'existing' ? (donor ? `<div class="picked"><div><b>${esc(donor.full_name)}</b><span class="sub muted" style="display:block;font-size:13px">${esc(place(donor))}${donor.phone ? ' · ' + esc(donor.phone) : ''}</span></div><button type="button" class="btn btn-ghost btn-sm" id="chg">Change</button></div>`
        : `<input class="inp" id="dsearch" placeholder="Search by name, phone, city or account number…"><div id="sugg"></div>`)
      : `<div class="fields"><label class="fld w2"><span>Full name of vaishnav <i>*</i></span><input class="inp" id="nd_full_name" placeholder="e.g. Rameshbhai Natvarlal Patel"></label>
          <label class="fld"><span>Phone</span><input class="inp" id="nd_phone"></label><label class="fld"><span>Email</span><input class="inp" id="nd_email" type="email"></label>
          <label class="fld w2"><span>Address</span><input class="inp" id="nd_address"></label></div><p class="muted" style="font-size:13px;margin-top:10px">A new account is created with the place and bank details entered below.</p>`}`;
    $$('[data-m]', w).forEach(b => b.onclick = () => {
      if (b.dataset.m === 'new' && donor) { donor = null; clearDonorFields(); }   // leaving a picked account
      mode = b.dataset.m; renderWho();
    });
    if ($('#chg', w)) $('#chg', w).onclick = () => { donor = null; clearDonorFields(); renderWho(); };
    const s = $('#dsearch', w);
    if (s) {
      let t; s.focus();
      s.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
        if (!s.value.trim()) { $('#sugg').innerHTML = ''; return; }
        const rows = await api('/donors?q=' + encodeURIComponent(s.value.trim()));
        $('#sugg').innerHTML = rows.length ? `<div class="sugg">${rows.slice(0, 20).map(d => `<button type="button" data-id="${d.id}"><span><b style="font-weight:500">${esc(d.full_name)}</b><span class="muted" style="font-size:13px"> · ${esc(place(d))}</span></span><span class="muted mono">${d.donation_count} entries</span></button>`).join('')}</div>`
          : `<div class="note" style="margin-top:8px">No account found. <button type="button" class="link" id="mknew">Create a new vaishnav →</button></div>`;
        $$('#sugg [data-id]').forEach(b => b.onclick = () => { donor = rows.find(r => r.id == b.dataset.id); fillFromDonor(donor); renderWho(); });
        if ($('#mknew')) $('#mknew').onclick = () => { mode = 'new'; renderWho(); $('#nd_full_name').value = s.value; };
      }, 220); };
    }
  };
  if (q.donor && !editing) { try { donor = await api('/donors/' + q.donor); fillFromDonor(donor); } catch {} }
  renderWho();
  let again = false;
  $$('button[type=submit]', form).forEach(b => b.onclick = () => { again = !!b.dataset.again; });
  form.onsubmit = async e => {
    e.preventDefault();
    const err = $('#ferr'); err.textContent = '';
    const body = formData(form);
    if (!editing) {
      if (mode === 'existing') { if (!donor) { err.textContent = 'Choose an existing account, or switch to "New vaishnav".'; return; } body.donor_id = donor.id; }
      else {
        body.donor = { full_name: $('#nd_full_name').value, phone: $('#nd_phone').value, email: $('#nd_email').value, address: $('#nd_address').value };
        if (!body.donor.full_name.trim()) { err.textContent = 'Enter the full name of the vaishnav.'; return; }
      }
    }
    if (!body.receipt_no || !body.date || !(Number(body.amount) > 0)) { err.textContent = 'Receipt number, date and amount are required.'; return; }
    $$('button[type=submit]', form).forEach(b => b.disabled = true);
    try {
      if (editing) { await api('/donations/' + editId, { method: 'PUT', body }); toast('Entry updated'); location.hash = '#/donations'; }
      else {
        await api('/donations', { method: 'POST', body }); toast(`Entry ${body.receipt_no} saved`);
        if (again) { location.hash = '#/new?r=' + Date.now(); } else location.hash = '#/donations';
      }
    } catch (x) { err.textContent = x.message; $$('button[type=submit]', form).forEach(b => b.disabled = false); }
  };
}

// ----- country-wise
PAGES.places = async (arg, q) => {
  head('Country-wise', 'Where the seva came from');
  const st = { period: q.period || 'all', month: q.month || thisMonth(), from: '', to: '' };
  $('#page').innerHTML = `<div class="filters">
      <div class="seg" id="per">${[['all', 'All time'], ['year', 'This year'], ['month', 'Month'], ['range', 'Date range']].map(([k, n]) => `<button type="button" data-p="${k}" class="${st.period === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <input class="inp hidden" type="month" id="pm" value="${st.month}"><input class="inp hidden" type="date" id="pf"><input class="inp hidden" type="date" id="pt">
    </div><div id="pbody"></div>`;
  const load = async () => {
    $('#pm').classList.toggle('hidden', st.period !== 'month');
    $('#pf').classList.toggle('hidden', st.period !== 'range'); $('#pt').classList.toggle('hidden', st.period !== 'range');
    const p = new URLSearchParams();
    if (st.period === 'year') { const y = new Date().getFullYear(); p.set('from', y + '-01-01'); p.set('to', y + '-12-31'); }
    if (st.period === 'month') p.set('month', st.month);
    if (st.period === 'range') { if (st.from) p.set('from', st.from); if (st.to) p.set('to', st.to); }
    const r = await api('/reports/places?' + p);
    const max = Math.max(1, ...r.countries.map(c => c.total));
    const linkQ = c => { const l = new URLSearchParams({ country: c }); if (st.period === 'month') l.set('month', st.month); if (p.get('from')) l.set('from', p.get('from')); if (p.get('to')) l.set('to', p.get('to')); return l; };
    $('#pbody').innerHTML = `<div class="grid g3" style="margin-bottom:20px">
        <div class="tile dark"><span class="mono">Total</span><span class="v num">${inrC(r.grand)}</span><span class="s">${inr(r.grand)}</span></div>
        <div class="tile"><span class="mono">Countries</span><span class="v num">${r.countries.length}</span><span class="s">${r.countries.filter(c => c.country !== 'India').length} outside India</span></div>
        <div class="tile"><span class="mono">From abroad</span><span class="v num">${inrC(r.countries.filter(c => c.country !== 'India').reduce((s, c) => s + c.total, 0))}</span><span class="s">Received from outside India</span></div></div>
      <div class="tbl-wrap">${r.countries.length ? `<table><thead><tr><th>Country</th><th class="r">Entries</th><th class="r">Vaishnavs</th><th style="width:28%">Share</th><th class="r">Amount</th><th></th></tr></thead><tbody>
      ${r.countries.map((c, i) => `<tr class="click" data-c="${i}"><td><b style="font-weight:500">${esc(c.country)}</b> <span class="muted">▾</span></td><td class="r num">${c.count}</td><td class="r num">${c.donors}</td>
        <td><div style="display:flex;gap:10px;align-items:center"><div class="hbar" style="flex:1"><i style="width:${(c.total / max * 100).toFixed(1)}%"></i></div><span class="num muted" style="font-size:12.5px;width:44px;text-align:right">${(c.total / r.grand * 100).toFixed(1)}%</span></div></td>
        <td class="r num"><b>${inr(c.total)}</b></td><td class="r"><a class="link" data-stop href="#/donations?${linkQ(c.country)}">Entries →</a></td></tr>
        <tr class="hidden" id="pc${i}"><td colspan="6" style="background:var(--paper-2);padding:0"><table><tbody>${r.places.filter(x => x.country === c.country).map(x => `
          <tr><td style="padding-left:34px">${esc(x.city)}</td><td>${esc(x.state)}</td><td class="r num">${x.count} entries</td><td class="r num">${inr(x.total)}</td></tr>`).join('')}</tbody></table></td></tr>`).join('')}
      </tbody><tfoot><tr><td>Total</td><td class="r num">${r.countries.reduce((s, c) => s + c.count, 0)}</td><td></td><td></td><td class="r num">${inr(r.grand)}</td><td></td></tr></tfoot></table>` : '<div class="empty">No entries for this period.</div>'}</div>`;
    $$('#pbody tr[data-c]').forEach(tr => tr.onclick = e => { if (!e.target.closest('[data-stop]')) $('#pc' + tr.dataset.c).classList.toggle('hidden'); });
  };
  $$('#per button').forEach(b => b.onclick = () => { st.period = b.dataset.p; $$('#per button').forEach(x => x.classList.toggle('on', x === b)); load(); });
  $('#pm').onchange = e => { st.month = e.target.value; load(); };
  $('#pf').onchange = e => { st.from = e.target.value; load(); };
  $('#pt').onchange = e => { st.to = e.target.value; load(); };
  await load();
  return load;
};

// ----- accounts
PAGES.accounts = async (arg, q) => {
  head('Accounts', 'Vaishnav accounts and their bank details', `<button class="btn btn-solid" id="addAcc">+ Add account</button>`);
  $('#page').innerHTML = `<div class="filters"><label class="f grow"><span>Search</span><input class="inp" id="aq" placeholder="Name, phone, city, country or account number…"></label></div><div class="tbl-wrap" id="atbl"></div>`;
  const load = async () => {
    const rows = await api('/donors?q=' + encodeURIComponent($('#aq').value.trim()));
    $('#atbl').innerHTML = rows.length ? `<table><thead><tr><th>Vaishnav</th><th>Place</th><th>Bank</th><th class="r">Entries</th><th class="r">Total</th><th>Last entry</th></tr></thead><tbody>
      ${rows.map(d => `<tr class="click" data-id="${d.id}"><td><b style="font-weight:500">${esc(d.full_name)}</b>${d.phone ? `<span class="sub">${esc(d.phone)}</span>` : ''}</td><td>${esc(place(d))}</td>
        <td>${esc(d.bank_name || '—')}${d.account_number ? `<span class="sub">A/c ${esc(d.account_number)}</span>` : ''}</td><td class="r num">${d.donation_count}</td><td class="r num"><b>${inr(d.total)}</b></td><td class="num">${dmy(d.last_date)}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">No accounts found.</div>';
    $$('#atbl tr[data-id]').forEach(tr => tr.onclick = () => showAccount(tr.dataset.id, load));
  };
  let t; $('#aq').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  $('#addAcc').onclick = () => accountForm(null, load);
  await load();
  if (q.open) showAccount(q.open, load);
  return load;
};
async function showAccount(id, reload) {
  const d = await api('/donors/' + id);
  const row = (k, v) => v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '';
  const total = d.donations.reduce((s, x) => s + x.amount, 0);
  const b = openDrawer(d.full_name, `
    <div class="grid g2"><div class="tile dark"><span class="mono">Total</span><span class="v num" style="font-size:1.9rem">${inrC(total)}</span><span class="s">${inr(total)}</span></div><div class="tile"><span class="mono">Entries</span><span class="v num" style="font-size:1.9rem">${d.donations.length}</span></div></div>
    <div class="card"><dl class="kv">${row('Phone', d.phone)}${row('Email', d.email)}${row('Address', d.address)}${row('Place', place(d))}</dl></div>
    <div class="card"><p class="mono muted" style="margin-bottom:10px">Bank details</p><dl class="kv">${row('Bank', d.bank_name)}${row('Account holder', d.account_holder)}${row('Account number', d.account_number)}${row('Account type', d.account_type)}${row('IFSC', d.ifsc)}${row('SWIFT / IBAN', d.swift)}${row('Branch', d.branch)}${row('UPI ID', d.upi_id)}</dl>
      ${!d.bank_name && !d.account_number && !d.upi_id ? '<p class="muted">No bank details yet.</p>' : ''}</div>
    ${d.notes ? `<div class="note">${esc(d.notes)}</div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-accent" href="#/new?donor=${d.id}">+ New entry for this account</a><button class="btn btn-ghost" id="edA">Edit account</button>${isAdmin() ? '<button class="btn btn-danger" id="delA">Delete</button>' : ''}</div>
    <div><p class="mono muted" style="margin-bottom:8px">History</p><div class="tbl-wrap">${d.donations.length ? `<table><thead><tr><th>Date</th><th>Receipt</th><th>Mode</th><th class="r">Amount</th></tr></thead><tbody>${d.donations.map(x => `<tr><td class="num">${dmy(x.date)}</td><td class="num">${esc(x.receipt_no)}</td><td>${esc(x.mode)}</td><td class="r num">${inr(x.amount)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No entries yet.</div>'}</div></div>`);
  $('#edA', b).onclick = () => accountForm(d, reload);
  if ($('#delA', b)) $('#delA', b).onclick = async () => {
    if (!confirm(`Delete the account of ${d.full_name}? Their past entries stay in the records. An admin can restore the account from the Deleted Archive.`)) return;
    try { await api('/donors/' + d.id, { method: 'DELETE' }); toast('Account deleted'); closeDrawer(); reload && reload(); } catch (e) { toast(e.message, true); }
  };
}
function accountForm(d, reload) {
  const v = d || { country: 'India' };
  const f = (n, l, a = '', c = '') => `<label class="fld ${c}"><span>${l}</span><input class="inp" name="${n}" value="${esc(v[n] ?? '')}" ${a}></label>`;
  const b = openDrawer(d ? 'Edit account' : 'New account', `<form class="form" id="af" novalidate style="gap:14px">
    <div class="fields" style="grid-template-columns:1fr 1fr">
      ${f('full_name', 'Full name <i>*</i>', 'required', 'w3')}${f('phone', 'Phone')}${f('email', 'Email', 'type="email"')}${f('address', 'Address', '', 'w3')}
      ${f('city', 'City / village')}${f('state', 'State / region')}<label class="fld"><span>Country</span><input class="inp" name="country" list="dlC3" value="${esc(v.country ?? 'India')}">${dl('dlC3', COUNTRIES)}</label>
    </div>
    <p class="mono muted" style="margin-top:6px">Bank details</p>
    <div class="fields" style="grid-template-columns:1fr 1fr">
      ${f('bank_name', 'Bank name')}${f('account_holder', 'Account holder')}${f('account_number', 'Account number')}
      <label class="fld"><span>Account type</span><select class="inp" name="account_type">${opts(['', 'Savings', 'Current', 'NRE', 'NRO', 'Foreign'], v.account_type || '')}</select></label>
      ${f('ifsc', 'IFSC')}${f('swift', 'SWIFT / IBAN')}${f('branch', 'Branch')}${f('upi_id', 'UPI ID')}
    </div>
    <label class="fld"><span>Notes</span><textarea class="inp" name="notes" rows="2">${esc(v.notes ?? '')}</textarea></label>
    <p class="err" id="aerr"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn btn-ghost" id="acan">Cancel</button><button class="btn btn-accent">${d ? 'Save changes' : 'Create account'}</button></div></form>`);
  $('#acan', b).onclick = closeDrawer;
  $('#af', b).onsubmit = async e => {
    e.preventDefault();
    const body = formData(e.target);
    if (!body.full_name.trim()) { $('#aerr').textContent = 'Full name is required.'; return; }
    try {
      if (d) await api('/donors/' + d.id, { method: 'PUT', body }); else await api('/donors', { method: 'POST', body });
      toast(d ? 'Account updated' : 'Account created'); closeDrawer(); reload && reload();
    } catch (x) { $('#aerr').textContent = x.message; }
  };
}

// ----- haveli expenses (admin)
PAGES.expenses = async () => {
  head('Haveli Expenses', 'Money spent by the haveli', `<button class="btn btn-solid" id="addE">+ Add expense</button>`);
  $('#page').innerHTML = `<div class="filters"><label class="f"><span>Month</span><input class="inp" type="month" id="em"></label><label class="f grow"><span>Search</span><input class="inp" id="eq" placeholder="Head, description, paid to…"></label></div>
    <div class="note">Festival expenses are recorded inside each festival and appear in statements and revenue automatically.</div><div class="tbl-wrap" id="etbl"></div>`;
  const load = async () => {
    const p = new URLSearchParams(); if ($('#em').value) p.set('month', $('#em').value); if ($('#eq').value.trim()) p.set('q', $('#eq').value.trim());
    const r = await api('/expenses?' + p);
    $('#etbl').innerHTML = r.rows.length ? `<table><thead><tr><th>Date</th><th>Head</th><th>Description</th><th>Paid to</th><th>Paid by</th><th>Mode / Bill</th><th class="r">Amount</th><th></th></tr></thead><tbody>
      ${r.rows.map(x => `<tr><td class="num" style="white-space:nowrap">${dmy(x.date)}</td><td><span class="badge">${esc(x.category)}</span></td><td>${esc(x.description || '')}</td><td>${esc(x.paid_to || '')}</td><td>${esc(x.paid_by || '')}</td>
        <td>${esc(x.mode || '')}${x.bill_no ? `<span class="sub">Bill ${esc(x.bill_no)}</span>` : ''}</td><td class="r num"><b>${inr(x.amount)}</b></td><td class="r"><button class="btn btn-danger btn-sm" data-del="${x.id}">Delete</button></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="6">Total · ${r.rows.length} expenses</td><td class="r num">${inr(r.total)}</td><td></td></tr></tfoot></table>` : '<div class="empty">No expenses recorded for this view.</div>';
    $$('#etbl [data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('Delete this expense? It can be restored from the Deleted Archive.')) return;
      const reason = prompt('Reason (optional):', ''); if (reason === null) return;
      try { await api('/expenses/' + b.dataset.del, { method: 'DELETE', body: { reason } }); toast('Expense deleted'); load(); } catch (e) { toast(e.message, true); }
    });
  };
  $('#em').onchange = load; let t; $('#eq').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  $('#addE').onclick = () => {
    const b = openDrawer('New expense', `<form class="form" id="xf" novalidate style="gap:14px"><div class="fields" style="grid-template-columns:1fr 1fr">
      <label class="fld"><span>Date <i>*</i></span><input class="inp" type="date" name="date" value="${todayISO()}"></label>
      <label class="fld"><span>Amount (₹) <i>*</i></span><input class="inp" type="number" name="amount" min="1" step="0.01"></label>
      <label class="fld w3"><span>Head <i>*</i></span><input class="inp" name="category" list="dlE" placeholder="e.g. Construction">${dl('dlE', EXP_CATS)}</label>
      <label class="fld w3"><span>Description</span><input class="inp" name="description"></label>
      <label class="fld"><span>Paid to</span><input class="inp" name="paid_to"></label><label class="fld"><span>Paid by</span><input class="inp" name="paid_by"></label>
      <label class="fld"><span>Mode</span><select class="inp" name="mode">${opts(MODES, 'Bank Transfer')}</select></label><label class="fld"><span>Bill / voucher no.</span><input class="inp" name="bill_no"></label>
    </div><p class="err" id="xerr"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn btn-accent">Save expense</button></div></form>`);
    $('#xf', b).onsubmit = async e => {
      e.preventDefault();
      try { await api('/expenses', { method: 'POST', body: formData(e.target) }); toast('Expense saved'); closeDrawer(); load(); } catch (x) { $('#xerr').textContent = x.message; }
    };
  };
  await load();
  return load;
};

// ----- festivals
let FEST_TAB = 'upcoming';
PAGES.festivals = async (arg) => {
  if (arg) return festivalDetail(arg);
  head('Festivals', 'The utsav calendar of the haveli', `<button class="btn btn-solid" id="addF">+ Add festivals</button>`);
  const all = await api('/festivals');
  const today = todayISO();
  $('#page').innerHTML = `<div class="filters"><div class="seg" id="ftab">${[['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']].map(([t, n]) => `<button data-t="${t}" class="${FEST_TAB === t ? 'on' : ''}">${n}</button>`).join('')}</div></div><div class="tbl-wrap" id="ftbl"></div>`;
  const render = () => {
    const tab = FEST_TAB;
    const rows = all.filter(f => tab === 'all' || (tab === 'upcoming' ? (f.end_date || f.date) >= today : (f.end_date || f.date) < today));
    if (tab === 'past') rows.reverse();
    $('#ftbl').innerHTML = rows.length ? `<table><thead><tr><th>Date</th><th>Festival</th><th>Responsibility</th><th>Status</th><th class="r">Budget</th><th class="r">Spent</th><th>Added by</th></tr></thead><tbody>
      ${rows.map(f => `<tr class="click" data-id="${f.id}"><td class="num" style="white-space:nowrap">${dmy(f.date)}${f.end_date ? `<span class="sub">to ${dmy(f.end_date)}</span>` : ''}</td><td><b style="font-weight:500">${esc(f.name)}</b>${(f.end_date || f.date) >= today ? `<span class="sub">${daysTo(f.date) <= 0 ? 'Today / ongoing' : 'In ' + daysTo(f.date) + ' days'}</span>` : ''}</td>
        <td>${f.responsible_person ? esc(f.responsible_person) + (f.responsible_phone ? `<span class="sub">${esc(f.responsible_phone)}</span>` : '') : '<span class="badge red">Not assigned</span>'}</td>
        <td><span class="badge ${f.status === 'completed' ? 'green' : f.status === 'cancelled' ? 'red' : f.status === 'in-progress' ? 'ink' : ''}">${esc(f.status)}</span></td>
        <td class="r num">${f.budget ? inr(f.budget) : '—'}</td><td class="r num"><b>${inr(f.spent)}</b><span class="sub">${f.expense_count} items</span></td><td>${esc(f.created_by_name || '')}</td></tr>`).join('')}
      </tbody></table>` : `<div class="empty">${tab === 'upcoming' ? 'No upcoming festivals. Add the festivals of the year with “+ Add festivals”.' : 'Nothing here yet.'}</div>`;
    $$('#ftbl tr[data-id]').forEach(tr => tr.onclick = () => location.hash = '#/festivals/' + tr.dataset.id);
  };
  $$('#ftab button').forEach(b => b.onclick = () => { FEST_TAB = b.dataset.t; $$('#ftab button').forEach(x => x.classList.toggle('on', x === b)); render(); });
  render();
  $('#addF').onclick = () => {
    const rowHtml = () => `<div class="fields frow" style="grid-template-columns:1.4fr 1fr 1fr 32px;align-items:end;padding-bottom:10px;border-bottom:1px solid var(--line)">
      <label class="fld"><span>Festival name</span><input class="inp" name="name"></label><label class="fld"><span>Date</span><input class="inp" type="date" name="date"></label>
      <label class="fld"><span>Responsibility</span><input class="inp" name="responsible_person" placeholder="Who takes it"></label><button type="button" class="x" data-rm title="Remove row">✕</button></div>`;
    const b = openDrawer('Add festivals', `<p class="muted">Add the festivals of the year — one row each. They appear on every dashboard automatically. Details and expenses can be added later.</p>
      <form id="ff" novalidate style="display:grid;gap:10px"><div id="frows">${rowHtml()}${rowHtml()}${rowHtml()}</div>
      <button type="button" class="btn btn-ghost btn-sm" id="frAdd" style="justify-self:start">+ Another row</button>
      <p class="err" id="ferr2"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn btn-accent">Save festivals</button></div></form>`);
    const wire = () => $$('[data-rm]', b).forEach(x => x.onclick = () => x.closest('.frow').remove());
    wire();
    $('#frAdd', b).onclick = () => { $('#frows', b).insertAdjacentHTML('beforeend', rowHtml()); wire(); };
    $('#ff', b).onsubmit = async e => {
      e.preventDefault();
      const rows = $$('.frow', b).map(r => ({ name: $('[name=name]', r).value.trim(), date: $('[name=date]', r).value, responsible_person: $('[name=responsible_person]', r).value.trim() })).filter(r => r.name || r.date);
      if (!rows.length) { $('#ferr2').textContent = 'Fill in at least one festival.'; return; }
      if (rows.some(r => !r.name || !r.date)) { $('#ferr2').textContent = 'Every row needs both a name and a date.'; return; }
      try { for (const r of rows) await api('/festivals', { method: 'POST', body: r }); toast(`${rows.length} festival${rows.length > 1 ? 's' : ''} added`); closeDrawer(); route(); }
      catch (x) { $('#ferr2').textContent = x.message; }
    };
  };
};
async function festivalDetail(id) {
  const f = await api('/festivals/' + id);
  head(f.name, 'Festival · ' + dmy(f.date), `<a class="btn btn-ghost" href="#/festivals">← All festivals</a><button class="btn btn-solid" id="edF">Edit details</button>${isAdmin() ? '<button class="btn btn-danger" id="delF">Delete</button>' : ''}`);
  const by = {};
  f.expenses.forEach(e => { const k = e.spent_by || 'Not specified'; by[k] = (by[k] || 0) + e.amount; });
  $('#page').innerHTML = `
    <div class="grid g4">
      <div class="tile dark"><span class="mono">Date</span><span class="v" style="font-size:1.9rem">${dmy(f.date)}</span><span class="s">${f.end_date ? 'to ' + dmy(f.end_date) : (daysTo(f.date) > 0 ? 'In ' + daysTo(f.date) + ' days' : daysTo(f.date) === 0 ? 'Today' : 'Past')}</span></div>
      <div class="tile"><span class="mono">Responsibility</span><span class="v" style="font-size:1.6rem;font-family:var(--body);font-weight:600">${esc(f.responsible_person || 'Not assigned')}</span><span class="s">${esc(f.responsible_phone || '')}</span></div>
      <div class="tile"><span class="mono">Spent</span><span class="v num">${inrC(f.spent)}</span><span class="s">${inr(f.spent)} · ${f.expenses.length} items</span></div>
      <div class="tile"><span class="mono">Budget</span><span class="v num">${f.budget ? inrC(f.budget) : '—'}</span><span class="s">${f.budget ? (f.spent > f.budget ? `<span class="delta down">Over by ${inr(f.spent - f.budget)}</span>` : `${inr(f.budget - f.spent)} remaining`) : 'No budget set'}</span></div>
    </div>
    ${f.description ? `<div class="card"><p>${esc(f.description)}</p></div>` : ''}
    <div class="grid g-main">
      <div class="card"><div class="card-h"><h2>Expenses</h2><span class="badge">${esc(f.status)}</span></div>
        <div class="tbl-wrap">${f.expenses.length ? `<table><thead><tr><th>Date</th><th>Item / work</th><th>Spent by</th><th>Paid to</th><th class="r">Amount</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>
        ${f.expenses.map(e => `<tr><td class="num" style="white-space:nowrap">${dmy(e.date)}</td><td>${esc(e.item)}${e.notes ? `<span class="sub">${esc(e.notes)}</span>` : ''}</td><td>${esc(e.spent_by || '—')}</td><td>${esc(e.paid_to || '—')}</td><td class="r num"><b>${inr(e.amount)}</b><span class="sub">by ${esc(e.entered_by || '')}</span></td>${isAdmin() ? `<td class="r"><button class="btn btn-danger btn-sm" data-del="${e.id}">Delete</button></td>` : ''}</tr>`).join('')}
        </tbody><tfoot><tr><td colspan="4">Total</td><td class="r num">${inr(f.spent)}</td>${isAdmin() ? '<td></td>' : ''}</tr></tfoot></table>` : '<div class="empty">No expenses recorded for this festival yet.</div>'}</div></div>
      <div class="grid" style="align-content:start">
        <div class="card"><div class="card-h"><h2>Add expense</h2></div>
          <form id="fx" novalidate style="display:grid;gap:10px">
            <label class="fld"><span>Item / work <i>*</i></span><input class="inp" name="item" placeholder="e.g. Flowers for shringar"></label>
            <div class="fields" style="grid-template-columns:1fr 1fr"><label class="fld"><span>Amount (₹) <i>*</i></span><input class="inp" type="number" name="amount" min="1" step="0.01"></label><label class="fld"><span>Date</span><input class="inp" type="date" name="date" value="${f.date}"></label></div>
            <div class="fields" style="grid-template-columns:1fr 1fr"><label class="fld"><span>Spent by</span><input class="inp" name="spent_by" placeholder="Who paid"></label><label class="fld"><span>Paid to</span><input class="inp" name="paid_to" placeholder="Shop / person"></label></div>
            <label class="fld"><span>Notes</span><input class="inp" name="notes"></label>
            <p class="err" id="fxerr"></p><button class="btn btn-accent">Add expense</button></form></div>
        <div class="card"><div class="card-h"><h2>Who spent how much</h2></div>${Object.keys(by).length ? `<div class="list">${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="li" style="grid-template-columns:minmax(0,1fr) auto"><span class="t">${esc(k)}</span><b class="num">${inr(v)}</b></div>`).join('')}</div>` : '<p class="muted">Nothing yet.</p>'}</div>
        <p class="muted" style="font-size:13px">Added by ${esc(f.created_by_name || '—')} on ${ist(f.created_at)}</p>
      </div>
    </div>`;
  $('#fx').onsubmit = async e => {
    e.preventDefault(); const body = formData(e.target);
    if (!body.item.trim() || !(Number(body.amount) > 0)) { $('#fxerr').textContent = 'Item and amount are required.'; return; }
    try { await api(`/festivals/${f.id}/expenses`, { method: 'POST', body }); toast('Expense added'); route(); } catch (x) { $('#fxerr').textContent = x.message; }
  };
  $$('[data-del]').forEach(b => b.onclick = async () => { if (!confirm('Delete this expense?')) return; try { await api('/festival-expenses/' + b.dataset.del, { method: 'DELETE' }); toast('Deleted'); route(); } catch (x) { toast(x.message, true); } });
  if ($('#delF')) $('#delF').onclick = async () => { if (!confirm(`Delete the festival "${f.name}"? It can be restored from the Deleted Archive.`)) return; try { await api('/festivals/' + f.id, { method: 'DELETE' }); toast('Festival deleted'); location.hash = '#/festivals'; } catch (x) { toast(x.message, true); } };
  $('#edF').onclick = () => {
    const b = openDrawer('Edit festival', `<form class="form" id="fe" novalidate style="gap:14px"><div class="fields" style="grid-template-columns:1fr 1fr">
      <label class="fld w3"><span>Name <i>*</i></span><input class="inp" name="name" value="${esc(f.name)}"></label>
      <label class="fld"><span>Date <i>*</i></span><input class="inp" type="date" name="date" value="${f.date}"></label><label class="fld"><span>End date (if more than one day)</span><input class="inp" type="date" name="end_date" value="${f.end_date || ''}"></label>
      <label class="fld"><span>Responsibility taken by</span><input class="inp" name="responsible_person" value="${esc(f.responsible_person || '')}"></label><label class="fld"><span>Their phone</span><input class="inp" name="responsible_phone" value="${esc(f.responsible_phone || '')}"></label>
      <label class="fld"><span>Budget (₹)</span><input class="inp" type="number" name="budget" value="${f.budget || ''}"></label>
      <label class="fld"><span>Status</span><select class="inp" name="status">${['planned', 'in-progress', 'completed', 'cancelled'].map(s => `<option ${s === f.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="fld w3"><span>Description / plan</span><textarea class="inp" name="description" rows="4">${esc(f.description || '')}</textarea></label>
    </div><p class="err" id="feerr"></p><div style="display:flex;justify-content:flex-end"><button class="btn btn-accent">Save</button></div></form>`);
    $('#fe', b).onsubmit = async e => { e.preventDefault(); try { await api('/festivals/' + f.id, { method: 'PUT', body: formData(e.target) }); toast('Festival updated'); closeDrawer(); route(); } catch (x) { $('#feerr').textContent = x.message; } };
  };
}

// ----- statements (admin)
PAGES.statements = async () => {
  head('Statements', 'Download a full statement as PDF, like a bank statement');
  const r = await api('/reports/revenue?months=24');
  $('#page').innerHTML = `
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>Monthly statement</h2></div>
        <div class="filters"><label class="f"><span>Month</span><input class="inp" type="month" id="sm" value="${thisMonth()}"></label>
        <label class="f" style="flex-direction:row;display:flex;gap:6px;align-items:center;padding-bottom:8px"><input type="checkbox" id="sx" checked> <span style="font-family:var(--body);font-size:13.5px;text-transform:none;letter-spacing:0;color:var(--ink)">Include expenses</span></label>
        <button class="btn btn-accent" id="sdl" style="margin-bottom:2px">Download PDF</button></div>
        <p class="muted" style="font-size:13px;margin-top:12px">Every entry of the month — date, receipt number, vaishnav, place, mode, reference and bank — with a running total, a country summary and the month's expenses.</p></div>
      <div class="card"><div class="card-h"><h2>Custom period</h2></div>
        <div class="filters"><label class="f"><span>From</span><input class="inp" type="date" id="rf"></label><label class="f"><span>To</span><input class="inp" type="date" id="rt" value="${todayISO()}"></label>
        <button class="btn btn-solid" id="rdl" style="margin-bottom:2px">PDF</button><button class="btn btn-ghost" id="rcsv" style="margin-bottom:2px">Excel (CSV)</button></div>
        <p class="muted" style="font-size:13px;margin-top:12px">Use for a quarter, a financial year (1 Apr – 31 Mar) or any other period. CSV opens in Excel.</p></div>
    </div>
    <div class="card"><div class="card-h"><h2>Recent months</h2><span class="mono">One click download</span></div><div class="tbl-wrap" id="smonths"></div></div>`;
  const months = rows => { $('#smonths').innerHTML = `<table><thead><tr><th>Month</th><th class="r">Entries</th><th class="r">Received</th><th class="r">Expenses</th><th class="r"></th></tr></thead><tbody>
      ${rows.slice().reverse().map(m => `<tr><td>${monthLabel(m.month)}</td><td class="r num">${m.count}</td><td class="r num"><b>${inr(m.donations)}</b></td><td class="r num">${inr(m.expenses)}</td><td class="r"><a class="btn btn-ghost btn-sm" href="/api/statements/pdf?month=${m.month}">Download PDF</a></td></tr>`).join('')}
    </tbody></table>`; };
  months(r.months);
  $('#sdl').onclick = () => { const m = $('#sm').value; if (!m) return toast('Choose a month', true); location.href = `/api/statements/pdf?month=${m}${$('#sx').checked ? '' : '&expenses=0'}`; };
  $('#rdl').onclick = () => { if (!$('#rf').value || !$('#rt').value) return toast('Choose both dates', true); location.href = `/api/statements/pdf?from=${$('#rf').value}&to=${$('#rt').value}`; };
  $('#rcsv').onclick = () => { const p = new URLSearchParams(); if ($('#rf').value) p.set('from', $('#rf').value); if ($('#rt').value) p.set('to', $('#rt').value); location.href = '/api/export/donations.csv?' + p; };
  return async () => months((await api('/reports/revenue?months=24')).months);
};

// ----- logins (admin)
PAGES.users = async () => {
  head('Logins', 'Who can sign in to this software', `<button class="btn btn-solid" id="addU">+ Create login</button>`);
  const rows = await api('/users');
  $('#page').innerHTML = `<div class="note"><b>Admin</b> can do everything, including revenue, statements, deleting and managing logins. <b>Vaishnav</b> can view entries and history, add new entries, accounts and festivals — but cannot delete or see revenue.</div>
    <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Last sign-in</th><th class="r">Actions</th></tr></thead><tbody>
    ${rows.map(u => `<tr><td><b style="font-weight:500">${esc(u.name)}</b>${u.phone ? `<span class="sub">${esc(u.phone)}</span>` : ''}</td><td class="num">${esc(u.username)}</td>
      <td><span class="badge ${u.role === 'admin' ? 'ink' : ''}">${u.role}</span></td><td>${u.active ? '<span class="badge green">Active</span>' : '<span class="badge red">Disabled</span>'}</td><td>${ist(u.last_login)}</td>
      <td class="r" style="white-space:nowrap"><button class="btn btn-ghost btn-sm" data-pw="${u.id}">Reset password</button> <button class="btn btn-ghost btn-sm" data-role="${u.id}" data-to="${u.role === 'admin' ? 'vaishnav' : 'admin'}">Make ${u.role === 'admin' ? 'vaishnav' : 'admin'}</button>
      ${u.id === ME.id ? '' : `<button class="btn ${u.active ? 'btn-danger' : 'btn-ghost'} btn-sm" data-act="${u.id}" data-to="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button>`}</td></tr>`).join('')}
    </tbody></table></div>`;
  const patch = async (id, body, msg) => { try { await api('/users/' + id, { method: 'PATCH', body }); toast(msg); route(); } catch (e) { toast(e.message, true); } };
  $$('[data-pw]').forEach(b => b.onclick = () => { const p = prompt('New password (at least 8 characters):'); if (p) patch(b.dataset.pw, { password: p }, 'Password reset'); });
  $$('[data-role]').forEach(b => b.onclick = () => { if (confirm(`Change this login to ${b.dataset.to}?`)) patch(b.dataset.role, { role: b.dataset.to }, 'Role changed'); });
  $$('[data-act]').forEach(b => b.onclick = () => { if (confirm(b.dataset.to === '1' ? 'Enable this login?' : 'Disable this login? They will not be able to sign in.')) patch(b.dataset.act, { active: b.dataset.to === '1' }, 'Saved'); });
  $('#addU').onclick = () => {
    const gen = () => { const c = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const a = crypto.getRandomValues(new Uint32Array(10)); return [...a].map(x => c[x % c.length]).join(''); };
    let role = 'vaishnav';
    const b = openDrawer('Create login', `<form class="form" id="uf" novalidate style="gap:14px">
      <div class="seg"><button type="button" class="on" data-r="vaishnav">Vaishnav</button><button type="button" data-r="admin">Admin</button></div>
      <label class="fld"><span>Full name <i>*</i></span><input class="inp" name="name"></label>
      <label class="fld"><span>Username <i>*</i></span><input class="inp" name="username" placeholder="e.g. rameshpatel" autocapitalize="off"><small>Letters, numbers, dot, dash or underscore. No spaces.</small></label>
      <label class="fld"><span>Password <i>*</i></span><div style="display:flex;gap:6px"><input class="inp" name="password" value="${gen()}"><button type="button" class="btn btn-ghost btn-sm" id="gen">New</button></div><small>Share this password with the person. They can change it from “My Account”.</small></label>
      <label class="fld"><span>Phone</span><input class="inp" name="phone"></label>
      <p class="err" id="uerr"></p><div style="display:flex;justify-content:flex-end"><button class="btn btn-accent">Create login</button></div></form>`);
    $$('[data-r]', b).forEach(x => x.onclick = () => { role = x.dataset.r; $$('[data-r]', b).forEach(y => y.classList.toggle('on', y === x)); });
    $('#gen', b).onclick = () => { $('[name=password]', b).value = gen(); };
    $('#uf', b).onsubmit = async e => { e.preventDefault(); try { await api('/users', { method: 'POST', body: { ...formData(e.target), role } }); toast('Login created'); closeDrawer(); route(); } catch (x) { $('#uerr').textContent = x.message; } };
  };
};

PAGES.activity = async () => {
  head('Activity Log', 'Everything done in the software, newest first');
  const rows = await api('/activity?limit=500');
  $('#page').innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>When (IST)</th><th>Who</th><th>What</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td class="num" style="white-space:nowrap">${ist(r.created_at)}</td><td>${esc(r.user_name || '')}</td><td>${esc(r.action)}${r.details ? `<span class="sub">${esc(r.details)}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">Nothing yet.</td></tr>'}
  </tbody></table></div>`;
};

PAGES.archive = async () => {
  head('Deleted Archive', 'Deleted items are hidden, never destroyed — restore them here');
  const a = await api('/archive');
  const sec = (title, ent, rows, cols) => `<div class="card"><div class="card-h"><h2>${title}</h2><span class="mono">${rows.length}</span></div><div class="tbl-wrap">${rows.length ? `<table><tbody>${rows.map(r => `<tr>${cols(r)}<td class="r"><button class="btn btn-ghost btn-sm" data-res="${ent}/${r.id}">Restore</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nothing deleted.</div>'}</div></div>`;
  $('#page').innerHTML =
    sec('Donation entries', 'donations', a.donations, r => `<td class="num">${esc(r.receipt_no)}</td><td>${esc(r.full_name)}<span class="sub">${dmy(r.date)}</span></td><td class="r num">${inr(r.amount)}</td><td>Deleted ${ist(r.deleted_at)} by ${esc(r.deleted_by_name || '')}${r.delete_reason ? `<span class="sub">Reason: ${esc(r.delete_reason)}</span>` : ''}</td>`) +
    sec('Haveli expenses', 'expenses', a.expenses, r => `<td>${esc(r.category)}<span class="sub">${dmy(r.date)}</span></td><td class="r num">${inr(r.amount)}</td><td>Deleted ${ist(r.deleted_at)}${r.delete_reason ? `<span class="sub">Reason: ${esc(r.delete_reason)}</span>` : ''}</td>`) +
    sec('Accounts', 'donors', a.donors, r => `<td>${esc(r.full_name)}<span class="sub">${esc([r.city, r.country].filter(Boolean).join(', '))}</span></td><td>Deleted ${ist(r.deleted_at)}</td>`) +
    sec('Festivals', 'festivals', a.festivals, r => `<td>${esc(r.name)}<span class="sub">${dmy(r.date)}</span></td><td>Deleted ${ist(r.deleted_at)}</td>`);
  $$('[data-res]').forEach(b => b.onclick = async () => { try { await api(`/archive/${b.dataset.res}/restore`, { method: 'POST' }); toast('Restored'); route(); } catch (e) { toast(e.message, true); } });
};

PAGES.settings = async () => {
  head('My Account', `${ME.name} · ${ME.role}`);
  $('#page').innerHTML = `<div class="grid g2">
    <div class="card"><div class="card-h"><h2>Change password</h2></div><form id="pw" novalidate style="display:grid;gap:12px;max-width:380px">
      <label class="fld"><span>Current password</span><input class="inp" type="password" name="current" autocomplete="current-password"></label>
      <label class="fld"><span>New password</span><input class="inp" type="password" name="next" autocomplete="new-password"><small>At least 8 characters.</small></label>
      <label class="fld"><span>Repeat new password</span><input class="inp" type="password" name="again" autocomplete="new-password"></label>
      <p class="err" id="pwerr"></p><button class="btn btn-solid" style="justify-self:start">Update password</button></form></div>
    ${isAdmin() ? `<div class="card"><div class="card-h"><h2>Data copy</h2><span class="mono">Data safety</span></div>
      <p class="muted" style="font-size:13.5px;margin-bottom:12px">Download one file with all the data: every entry, account, festival, expense, login and the activity log, deleted items included. This software does not make copies by itself, so download one regularly (for example at the end of every month) and keep it somewhere safe, such as Google Drive.</p>
      <p class="muted" style="font-size:13.5px;margin-bottom:14px">The file holds bank details and sign-in data: keep it private. It can be loaded back into an empty database with the restore steps in the README.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-accent" href="/api/export/all.json">Download full data</a></div></div>` : ''}</div>`;
  $('#pw').onsubmit = async e => {
    e.preventDefault(); const b = formData(e.target);
    if (b.next !== b.again) { $('#pwerr').textContent = 'The new passwords do not match.'; return; }
    try { await api('/auth/password', { method: 'POST', body: b }); toast('Password updated'); e.target.reset(); $('#pwerr').textContent = ''; } catch (x) { $('#pwerr').textContent = x.message; }
  };
};

// ---------------- boot ----------------
// Entry gate: the dashboard opens only straight after a password sign-in, or on a page refresh
// of an open session. Leaving the dashboard (to the website, closing the tab, back button,
// a new tab or a typed link) ends the session, so coming back needs the password again.
const GATE = 'ph_gate';
async function signOut() {
  sessionStorage.removeItem(GATE);
  try { await fetch('/api/auth/logout', { method: 'POST', keepalive: true }); } catch {}
  location.replace('/login');
}
function gateAllows() {
  const nav = performance.getEntriesByType('navigation')[0];
  const type = nav ? nav.type : 'navigate';
  const g = sessionStorage.getItem(GATE);
  if (g === 'fresh') { sessionStorage.setItem(GATE, 'active'); return true; }   // just signed in
  return g === 'active' && type === 'reload';                                   // refresh only
}
window.addEventListener('pageshow', e => { if (e.persisted) signOut(); });     // restored by the back button

(async function boot() {
  if (!gateAllows()) { await signOut(); return; }
  try { ME = await api('/auth/me'); } catch { return; }
  $('#meName').textContent = ME.name; $('#meUser').textContent = '@' + ME.username;
  $('#av').textContent = ME.name.trim()[0].toUpperCase();
  $('#roleTag').textContent = ME.role === 'admin' ? 'Admin panel' : 'Vaishnav panel';
  buildNav();
  $('#logout').onclick = signOut;
  // The logo goes to the website: that is leaving the dashboard, so sign out first.
  $('.brand').addEventListener('click', async e => { e.preventDefault(); sessionStorage.removeItem(GATE); await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/'; });
  $('#burger').onclick = () => { $('#side').classList.add('on'); $('#scrim').classList.add('on'); };
  $('#nav').addEventListener('click', e => { if (e.target.closest('a')) closeDrawer(); });
  window.addEventListener('hashchange', route);
  route();
})();
