(() => {
  // live clock — Moti Paneli (IST)
  const clock = document.getElementById('clock');
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const tick = () => { clock.textContent = fmt.format(new Date()); };
  tick(); setInterval(tick, 1000);
  document.getElementById('yr').textContent = new Date().getFullYear();

  // header state
  const hdr = document.getElementById('hdr');
  const onScroll = () => hdr.classList.toggle('scrolled', window.scrollY > 30);
  onScroll(); window.addEventListener('scroll', onScroll, { passive: true });

  // mobile overlay menu
  const ov = document.getElementById('overlay'), mb = document.getElementById('menuBtn');
  const setMenu = open => {
    ov.classList.toggle('open', open); ov.setAttribute('aria-hidden', String(!open));
    mb.setAttribute('aria-expanded', String(open)); document.body.style.overflow = open ? 'hidden' : '';
  };
  mb.addEventListener('click', () => setMenu(true));
  document.getElementById('menuClose').addEventListener('click', () => setMenu(false));
  ov.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setMenu(false)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });

  // login dropdown: Admin / Vaishnav
  const dd = document.getElementById('loginDd'), ddBtn = document.getElementById('loginBtn');
  const setDd = open => { dd.classList.toggle('open', open); ddBtn.setAttribute('aria-expanded', String(open)); };
  ddBtn.addEventListener('click', e => { e.stopPropagation(); setDd(!dd.classList.contains('open')); });
  document.addEventListener('click', e => { if (!dd.contains(e.target)) setDd(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') setDd(false); });

  // scroll reveal
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }),
    { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  document.querySelectorAll('.rv').forEach(el => io.observe(el));

  // active nav
  const links = [...document.querySelectorAll('.nav a')];
  const so = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) links.forEach(l => l.classList.toggle('active', l.getAttribute('href') === '#' + e.target.id));
  }), { rootMargin: '-45% 0px -50% 0px' });
  ['haveli', 'lineage', 'principles', 'seva', 'utsav'].forEach(id => so.observe(document.getElementById(id)));

  // principles accordion
  document.querySelectorAll('.prin-head').forEach(btn => btn.addEventListener('click', () => {
    const item = btn.parentElement, open = !item.classList.contains('open');
    item.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open));
  }));

  // seva stepper — the eight darshans
  const D = [
    { n: 'Mangla', w: 'Before sunrise', d: 'The first darshan of the day. Shri Thakorji is lovingly awakened, offered Mangla bhog, and the Vaishnavs receive the first glimpse of the Lord in the stillness of dawn.', t: ['Awakening', 'Mangla bhog', 'Mangla aarti'], sky: '#2a2433', orb: '#e3a13a', a: 8 },
    { n: 'Shringar', w: 'Early morning', d: 'Shri Thakorji is bathed and adorned with the vastra and shringar chosen for the day, the season and the utsav, and shown a mirror to see His own beauty.', t: ['Vastra', 'Shringar', 'Darpan'], sky: '#5b3a2e', orb: '#f0b955', a: 30 },
    { n: 'Gwal', w: 'Morning', d: 'Remembering the Lord going out with His cowherd friends to graze the cows in the forests of Vraj, light refreshments are offered for the journey.', t: ['Gau-charan', 'Sakha bhav', 'Leela'], sky: '#7a4a2a', orb: '#f6c870', a: 55 },
    { n: 'Rajbhog', w: 'Midday', d: 'The principal offering of the day — many preparations offered with great love — followed by aarti, after which the Lord takes His midday rest.', t: ['Rajbhog', 'Aarti', 'Anosar'], sky: '#9a3b22', orb: '#ffd98a', a: 90 },
    { n: 'Utthapan', w: 'Afternoon', d: 'Shri Thakorji is gently awakened from His afternoon rest, with kirtan sung softly so as not to startle Him, and offered fruits.', t: ['Awakening', 'Fruits', 'Soft kirtan'], sky: '#8a4426', orb: '#f6c870', a: 125 },
    { n: 'Bhog', w: 'Late afternoon', d: 'An offering of bhog as the Lord prepares to return from the forest, accompanied by the kirtan of the afternoon raag.', t: ['Bhog', 'Kirtan', 'Afternoon raag'], sky: '#6a3a2c', orb: '#f0b955', a: 150 },
    { n: 'Sandhya Aarti', w: 'Dusk', d: 'At twilight the Lord returns home with the cows, the dust of Vraj in the air, and is welcomed with aarti — as Shri Yashodaji welcomed her child.', t: ['Return from the forest', 'Aarti', 'Twilight'], sky: '#3c2b33', orb: '#c8341b', a: 172 },
    { n: 'Shayan', w: 'Night', d: 'The last darshan of the day. Shayan bhog is offered and Shri Thakorji is lovingly prepared for rest, with the gentle kirtan of the night.', t: ['Shayan bhog', 'Night kirtan', 'Rest'], sky: '#16161d', orb: '#e9e4d8', a: 172, moon: true },
  ];
  const steps = document.getElementById('steps'), panel = document.getElementById('stepPanel');
  const sky = document.getElementById('sky'), orb = document.getElementById('orb');
  let cur = 0;
  D.forEach((s, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.role = 'tab'; b.textContent = String(i + 1).padStart(2, '0') + ' ' + s.n;
    b.addEventListener('click', () => show(i));
    steps.appendChild(b);
  });
  function show(i) {
    cur = (i + D.length) % D.length;
    const s = D[cur];
    [...steps.children].forEach((b, j) => b.setAttribute('aria-selected', String(j === cur)));
    panel.innerHTML = `<h3>${s.n}</h3><p class="when">${String(cur + 1).padStart(2, '0')} · ${s.w}</p><p>${s.d}</p><ul>${s.t.map(x => `<li>${x}</li>`).join('')}</ul>`;
    panel.classList.remove('fade'); void panel.offsetWidth; panel.classList.add('fade');
    const ang = Math.PI - (s.a / 180) * Math.PI;
    const cx = 300 + 260 * Math.cos(ang), cy = 400 - 260 * Math.sin(ang) * (s.moon ? 0.62 : 1);
    orb.setAttribute('cx', s.moon ? 470 : cx.toFixed(1)); orb.setAttribute('cy', s.moon ? 120 : cy.toFixed(1));
    orb.setAttribute('r', s.moon ? 26 : 34); orb.setAttribute('fill', s.orb);
    sky.style.background = s.sky;
    document.getElementById('sevaCount').textContent = String(cur + 1).padStart(2, '0') + ' / 08';
    document.getElementById('sevaBig').textContent = s.n;
  }
  document.getElementById('prevS').addEventListener('click', () => show(cur - 1));
  document.getElementById('nextS').addEventListener('click', () => show(cur + 1));
  show(0);
})();
