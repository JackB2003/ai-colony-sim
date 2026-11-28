'use strict';
// AI Colony viewer: a small pixel-art map plus dashboard panels. Read-only apart from the
// pause / resume / next-day buttons. No libraries.

const T = 8; // pixels per map tile
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// money: whole dollars with a $ sign; price: dollars and cents (wages and market prices)
const money = (n) => `${n < 0 ? '-' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
const price = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`;
const pct = (x) => `${(x * 100).toFixed(0)}%`;
// tooltip attribute for a hoverable (or tappable) explanation
const tp = (text) => ` data-tip="${esc(text)}"`;

const TIPS = {
  people: 'Everyone alive in the colony, children included.',
  working: 'Share of adults who currently have a job (private or for the town).',
  treasury: 'Money the town government holds. It comes from income tax on wages and sales tax on purchases, and pays for the president, public works and benefits. Money is only moved, never created: when the treasury grows, household savings shrink by about the same amount.',
  food: 'Current price of one unit of food. "Starts at" is the price on day 1. Why prices move: if people want more than the farms make, the price rises about 3% a day; if there is plenty, it falls. A high price also makes the seller hire more workers, which brings the price back down.',
  goods: 'Current price of one unit of goods (tools, furniture and similar). "Starts at" is the price on day 1. Why prices move: more demand than supply pushes the price up, plenty of supply lets it drift down.',
  services: 'Current price of one unit of services (tavern, repairs and similar). "Starts at" is the price on day 1. Why prices move: when more people want it than the tavern can serve the price climbs, then higher profit means more hiring and the price eases back.',
  president: 'The elected leader. The president sets the income tax and sales tax.',
  businesses: 'Private businesses that employ people. Homes and town-built items are counted alongside.',
  gini: 'Wealth gap (Gini score). 0 means everyone has the same money, 1 means one person has everything. Around 0.4 to 0.5 is typical of real countries.',
  savings: 'Money this person has saved up.',
  wage: 'What the person is paid for each colony day of work, before income tax.',
  age: 'Age in years. A baby may be on the way if it says expecting.',
  work: 'Current job. Unemployed adults can get a town job or benefit.',
  partner: 'Spouse or partner, if any.',
  children: 'Children of this person.',
  histLo: 'Where the savings record starts and the lowest point it has reached.',
  histHi: 'The highest point of their savings, and what they have right now.',
  traits: 'Personality traits, fixed at birth, that push their choices (jobs, saving, voting, family).',
  ambition: 'How strongly they chase better pay, new jobs and starting businesses.',
  thrift: 'How much they prefer saving over spending.',
  sociability: 'How much they care about family and community, such as having children.',
  risk: 'How willing they are to gamble, for example by starting a business.',
  kindness: 'How much they favor helping others, such as higher taxes for benefits.',
  model: 'The Claude model that makes the big decisions.',
  calls: 'AI decisions made today versus the daily limit that protects your usage.',
  status: 'Whether decisions are being made by the AI or by the built-in plain rules.',
  alltime: 'Total AI answers, plain-rule fallbacks, and tokens used since the colony began.',
};
const CHART_TIPS = {
  Population: 'Number of people over time.',
  Unemployment: 'Share of adults without a job, over time.',
  Treasury: 'Dollars in the town treasury over time.',
  'Taxes (income, sales)': 'Blue line is income tax on wages, purple line is sales tax on purchases.',
  'Prices vs start': 'Green is food, orange is goods, purple is services. 1.00x is the day-1 price, 2.00x means it doubled.',
  'Wealth gap': 'Gini score over time. Lower means wealth is more evenly shared.',
};

let S = null; // latest /api/state
let skew = 0; // server clock minus browser clock
let selected = null;
let stats = [];
let hitTargets = [];
let staticLayer = null;
let staticKey = '';

const KIND_LABEL = {
  vote: 'voted', set_taxes: 'on taxes', have_child: 'on having a child', found_business: 'on starting a business', job_choice: 'on a job',
};

// ---- data ---------------------------------------------------------------------

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

async function refresh() {
  try {
    S = await api('api/state');
    skew = S.serverTime - Date.now();
    renderTop();
    renderCards();
    renderPeople();
    renderAi();
    if (selected != null) loadDetail(selected, false);
  } catch (e) {
    $('when').textContent = 'cannot reach the colony…';
  }
}

async function refreshSlow() {
  try {
    const [st, ev, dc, rp] = await Promise.all([api('api/stats'), api('api/events?limit=40'), api('api/decisions?limit=20'), api('api/reports?limit=12')]);
    stats = st;
    renderCharts();
    renderChron(ev);
    renderVoices(dc);
    renderReports(rp);
  } catch (e) { /* keep what we have */ }
}

async function control(action) {
  $('btnPause').disabled = true;
  $('btnTick').disabled = true;
  try {
    await api('api/control', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'colony' }, body: JSON.stringify({ action }) });
  } catch (e) { alert(`That did not work: ${e.message}`); }
  await refresh();
  await refreshSlow();
}

// ---- top bar and cards -----------------------------------------------------------

function dayProgress() {
  if (!S || S.clock.paused) return 0.5;
  const left = S.clock.nextTickAt - (Date.now() + skew);
  return Math.min(1, Math.max(0, 1 - left / S.tickMs));
}

function renderTop() {
  const f = dayProgress();
  const mins = Math.min(24 * 60 - 1, Math.floor(f * 24 * 60));
  const hh = String(Math.floor(mins / 60)).padStart(2, '0');
  const mm = String(mins % 60).padStart(2, '0');
  const left = Math.max(0, S.clock.nextTickAt - (Date.now() + skew));
  const nextTxt = S.clock.paused ? '' : ` · next day in ${left > 90000 ? Math.round(left / 60000) + ' min' : Math.round(left / 1000) + ' s'}`;
  $('when').textContent = `Year ${S.year} · day ${S.dayOfYear} of 365 · colony day ${S.day} of ${S.maxDays}${S.clock.paused ? '' : ' · ' + hh + ':' + mm}${nextTxt}`;
  const chip = $('chip');
  chip.textContent = S.clock.ticking ? 'Thinking…' : S.clock.paused ? 'Paused' : 'Running';
  chip.className = 'chip ' + (S.clock.paused ? 'pause' : 'run');
  $('btnPause').textContent = S.clock.paused ? 'Resume' : 'Pause';
  $('btnPause').disabled = S.clock.ticking;
  $('btnTick').disabled = S.clock.ticking;
  // A public, watch-only viewer has no controls.
  $('btnPause').hidden = $('btnTick').hidden = !!S.readOnly;
  const b = $('banner');
  const msg = S.clock.pauseReason || S.clock.lastError;
  b.hidden = !msg;
  b.textContent = msg || '';
}

function card(k, v, s, tip) {
  return `<div class="card"${tip ? tp(tip) : ''}><div class="k">${esc(k)}</div><div class="v">${v}</div><div class="s">${esc(s || '')}</div></div>`;
}

function renderCards() {
  const st = S.stat;
  const pres = S.citizens.find((c) => c.isPresident);
  $('cards').innerHTML = [
    card('People', st.population, `${st.adults} adults`, TIPS.people),
    card('Working', pct(1 - st.unemployment), `${st.employed} of ${st.adults} adults`, TIPS.working),
    card('Treasury', money(S.gov.cash), `income tax ${pct(S.gov.incomeTax)}, sales ${pct(S.gov.salesTax)}`, TIPS.treasury),
    card('Food', price(S.market.food.price), `starts at ${price(S.market.food.base)}`, TIPS.food),
    card('Goods', price(S.market.goods.price), `starts at ${price(S.market.goods.base)}`, TIPS.goods),
    card('Services', price(S.market.services.price), `starts at ${price(S.market.services.base)}`, TIPS.services),
    card('President', esc(pres ? pres.name : 'none'), pres ? `age ${pres.age}` : '', TIPS.president),
    card('Businesses', S.businesses.length, `${S.houses.length} homes · ${S.gov.infrastructure} built by the town`, TIPS.businesses),
    card('Wealth gap', st.gini.toFixed(2), '0 equal, 1 one person has all', TIPS.gini),
  ].join('');
}

// ---- people and detail -------------------------------------------------------------

function jobText(c) {
  if (!c.adult) return 'child';
  if (!c.job) return 'unemployed';
  return c.job.type === 'gov' ? `town ${c.job.role}` : `${c.job.role} · ${c.job.name || ''}`;
}

function renderPeople() {
  const list = [...S.citizens].sort((a, b) => (b.adult - a.adult) || a.name.localeCompare(b.name));
  $('people').innerHTML = list.map((c) => `
    <div class="person${c.id === selected ? ' sel' : ''}" data-id="${c.id}">
      <div><span class="n">${esc(c.name)}</span>${c.isPresident ? ' ★' : ''}<div class="m">${c.age} · ${esc(jobText(c))}${c.hunger > 0 ? ' · hungry' : ''}</div></div>
      <div class="c"${tp('Savings: ' + TIPS.savings)}>${money(c.cash)}</div>
    </div>`).join('');
}

async function loadDetail(id, scroll = true) {
  selected = id;
  try {
    const [d, hist] = await Promise.all([api(`api/citizen/${id}`), api(`api/citizen/${id}/history`)]);
    $('detail').hidden = false;
    $('dName').textContent = `${d.name}${d.isPresident ? ' ★ president' : ''}`;
    const bar = (k, v, tip) => `<div class="row"${tp(tip)}><span>${k}</span><span>${pct(v)}</span></div><div class="bar${v > 0.8 ? ' max' : v > 0.6 ? ' hot' : ''}"><i style="width:${Math.round(v * 100)}%"></i></div>`;
    $('dBody').innerHTML = `
      <div class="row"${tp(TIPS.age)}><span>Age</span><span>${d.age}${d.expecting ? ' · expecting a baby' : ''}</span></div>
      <div class="row"${tp(d.wage ? TIPS.work + ' ' + TIPS.wage : TIPS.work)}><span>Work</span><span>${esc(jobText(d))}${d.wage ? ' · ' + price(d.wage) + '/day' : ''}</span></div>
      <div class="row"${tp(TIPS.savings)}><span>Savings</span><span>${money(d.cash)}</span></div>
      <div class="row"${tp(TIPS.partner)}><span>Partner</span><span>${esc(d.partner || 'none')}</span></div>
      <div class="row"${tp(TIPS.children)}><span>Children</span><span>${d.children.length ? esc(d.children.join(', ')) : 'none'}</span></div>
      <h3${tp(TIPS.savings + ' The line shows how it changed day by day.')}>Savings over time</h3>
      <canvas id="histChart" width="300" height="60" style="width:100%;height:60px"></canvas>
      <div class="row"><span class="muted" id="histLo"${tp(TIPS.histLo)}></span><span class="muted" id="histHi"${tp(TIPS.histHi)}></span></div>
      <h3>Work history</h3>
      <ul>${workHistory(hist)}</ul>
      <h3${tp(TIPS.traits)}>Personality</h3>
      ${bar('Ambition', d.traits.ambition, TIPS.ambition)}${bar('Thrift', d.traits.thrift, TIPS.thrift)}${bar('Sociability', d.traits.sociability, TIPS.sociability)}${bar('Risk taking', d.traits.risk, TIPS.risk)}${bar('Kindness', d.traits.kindness, TIPS.kindness)}
      <h3>Memories</h3>
      <ul>${d.memory.length ? d.memory.map((m) => `<li><span class="muted">day ${m.day}</span> ${esc(m.text)}</li>`).join('') : '<li class="muted">nothing yet</li>'}</ul>
      <h3>Decisions</h3>
      <ul>${d.decisions.length ? d.decisions.map((x) => `<li><span class="muted">day ${x.day}</span> ${esc(KIND_LABEL[x.kind] || x.kind)}: <b>${esc(choiceText(x.kind, x.choice))}</b>${x.source === 'ai' ? '<span class="badge ai">AI</span>' : ''}<br><span class="muted">${esc(x.reason)}</span></li>`).join('') : '<li class="muted">none yet</li>'}</ul>`;
    drawHistory(hist);
    renderPeople();
    if (scroll) $('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    selected = null;
    $('detail').hidden = true;
  }
}

function workHistory(hist) {
  if (!hist.length) return '<li class="muted">history starts today</li>';
  const out = [];
  let last = null;
  for (const h of hist) {
    if (h.job !== last) { out.push({ day: h.day, job: h.job }); last = h.job; }
  }
  return out.map((o) => `<li><span class="muted">from day ${o.day}</span> ${esc(o.job || 'no work')}</li>`).join('');
}

function drawHistory(hist) {
  const cv = $('histChart');
  if (!cv) return;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, cv.width, cv.height);
  if (hist.length < 2) { $('histLo').textContent = 'needs 2 days'; $('histHi').textContent = ''; return; }
  const vals = hist.map((h) => h.cash);
  let lo = Math.min(...vals); let hi = Math.max(...vals);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  c.strokeStyle = '#6fcf97'; c.lineWidth = 2; c.beginPath();
  vals.forEach((v, k) => {
    const x = (k / (vals.length - 1)) * (cv.width - 2) + 1;
    const y = cv.height - 2 - ((v - lo) / (hi - lo)) * (cv.height - 4);
    if (k === 0) c.moveTo(x, y); else c.lineTo(x, y);
  });
  c.stroke();
  $('histLo').textContent = `from day ${hist[0].day} · lowest ${money(lo)}`;
  $('histHi').textContent = `highest ${money(hi)} · now ${money(vals[vals.length - 1])}`;
}

function choiceText(kind, choice) {
  if (kind === 'vote' && S) {
    const c = S.citizens.find((x) => String(x.id) === String(choice));
    return c ? c.name : `citizen ${choice}`;
  }
  return String(choice).replace(/_/g, ' ');
}

// ---- voices, chronicle, ai box -----------------------------------------------------------

function renderVoices(rows) {
  if (!rows.length) { $('voices').innerHTML = '<div class="muted">No big decisions yet. They happen at elections, tax reviews, and when someone considers a baby or a business.</div>'; return; }
  $('voices').innerHTML = rows.map((r) => `
    <div class="voice">
      <div class="who">${esc(r.name || 'someone')} · day ${r.day} · ${esc(KIND_LABEL[r.kind] || r.kind)}: <b>${esc(choiceText(r.kind, r.choice))}</b>${r.source === 'ai' ? '<span class="badge ai">AI</span>' : '<span class="badge">rule</span>'}</div>
      <q>${esc(r.reason)}</q>
    </div>`).join('');
}

function renderReports(rows) {
  if (!rows.length) {
    $('reports').innerHTML = '<div class="muted">The first report is written when the colony finishes its seventh day.</div>';
    return;
  }
  const one = (r, open) => `
    <details class="rep"${open ? ' open' : ''}>
      <summary>Days ${r.fromDay} to ${r.toDay}${r.source === 'ai' ? '<span class="badge ai">AI</span>' : '<span class="badge">plain</span>'}</summary>
      <p>${esc(r.text).replace(/\n/g, '<br>')}</p>
      ${r.note ? `<p class="muted">Written without the AI: ${esc(r.note)}</p>` : ''}
    </details>`;
  $('reports').innerHTML = rows.map((r, i) => one(r, i === 0)).join('');
}

function renderChron(rows) {
  $('chron').innerHTML = rows.length
    ? rows.map((r) => `<li><b>day ${r.day}</b>${esc(r.text)}</li>`).join('')
    : '<li class="muted">The story starts when the first day ends.</li>';
}

function usageBar(label, u, limit) {
  if (!u) return `<div class="row"><span>${label}</span><span class="muted">not measured yet</span></div>`;
  const v = Math.min(1, u.u);
  return `<div class="row"><span>${label}</span><span>${pct(u.u)} (colony pauses at ${pct(limit)})</span></div><div class="bar${u.u >= limit ? ' max' : u.u >= limit - 0.15 ? ' hot' : ''}"><i style="width:${Math.round(v * 100)}%"></i></div>`;
}

function renderAi() {
  const a = S.ai;
  if (a.disabled) { $('aiBox').innerHTML = '<div class="muted">The AI is switched off. Decisions use the plain rules.</div>'; return; }
  const t = a.total || {};
  $('aiBox').innerHTML = `
    <div class="row"${tp(TIPS.model)}><span>Model</span><span>${esc(a.model)}</span></div>
    <div class="row"${tp(TIPS.calls)}><span>Calls today</span><span>${a.callsToday} of ${a.dailyCap}</span></div>
    ${usageBar('Your Claude 5-hour use', a.usage && a.usage.five_hour, 0.7)}
    ${usageBar('Your Claude weekly use', a.usage && a.usage.seven_day, 0.8)}
    <div class="row"${tp(TIPS.status)}><span>Status</span><span>${a.paused ? esc('using plain rules: ' + a.paused) : 'AI is deciding'}</span></div>
    <div class="row"${tp(TIPS.alltime)}><span>All time</span><span>${t.ai || 0} AI answers · ${t.fell || 0} plain-rule · ${((t.in || 0) + (t.out || 0)).toLocaleString('en-US')} tokens</span></div>
    ${a.lastError ? `<div class="row"><span>Last problem</span><span class="muted">${esc(a.lastError.slice(0, 90))}</span></div>` : ''}`;
}

// ---- charts ----------------------------------------------------------------------------------

const CHARTS = [
  { title: 'Population', series: [{ f: (s) => s.population, c: '#6fcf97' }], fmt: (v) => Math.round(v) },
  { title: 'Unemployment', series: [{ f: (s) => s.unemployment * 100, c: '#eb5757' }], fmt: (v) => v.toFixed(0) + '%' },
  { title: 'Treasury', series: [{ f: (s) => s.treasury, c: '#f2c94c' }], fmt: (v) => money(v) },
  { title: 'Taxes (income, sales)', series: [{ f: (s) => s.incomeTax * 100, c: '#6aa9ff' }, { f: (s) => s.salesTax * 100, c: '#bb86fc' }], fmt: (v) => v.toFixed(0) + '%' },
  { title: 'Prices vs start', series: [{ f: (s, b) => s.foodPrice / b.food, c: '#6fcf97' }, { f: (s, b) => s.goodsPrice / b.goods, c: '#f2994a' }, { f: (s, b) => s.servicesPrice / b.services, c: '#bb86fc' }], fmt: (v) => v.toFixed(2) + 'x' },
  { title: 'Wealth gap', series: [{ f: (s) => s.gini, c: '#6aa9ff' }], fmt: (v) => v.toFixed(2) },
];

function renderCharts() {
  const host = $('charts');
  if (!host.children.length) {
    host.innerHTML = CHARTS.map((c, i) => `<div class="chart"${tp(CHART_TIPS[c.title])}><div class="k"><span>${c.title}</span><span id="cv${i}"></span></div><canvas id="cc${i}" width="240" height="54"></canvas></div>`).join('');
  }
  const base = S ? { food: S.market.food.base, goods: S.market.goods.base, services: S.market.services.base } : { food: 1, goods: 1, services: 1 };
  CHARTS.forEach((c, i) => {
    const cv = $('cc' + i);
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    if (stats.length < 2) { $('cv' + i).textContent = 'needs 2 days'; return; }
    const all = c.series.map((s) => stats.map((row) => s.f(row, base)));
    const flat = all.flat();
    let lo = Math.min(...flat);
    let hi = Math.max(...flat);
    if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.1;
    lo -= pad; hi += pad;
    g.strokeStyle = 'rgba(128,140,160,.25)';
    g.beginPath(); g.moveTo(0, cv.height - 0.5); g.lineTo(cv.width, cv.height - 0.5); g.stroke();
    all.forEach((vals, si) => {
      g.strokeStyle = c.series[si].c;
      g.lineWidth = 2;
      g.beginPath();
      vals.forEach((v, k) => {
        const x = (k / Math.max(1, vals.length - 1)) * (cv.width - 2) + 1;
        const y = cv.height - 2 - ((v - lo) / (hi - lo)) * (cv.height - 4);
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
      g.stroke();
    });
    $('cv' + i).textContent = all.map((vals) => c.fmt(vals[vals.length - 1])).join(' · ');
  });
}

// ---- the map ------------------------------------------------------------------------------------

const canvas = $('map');
const g = canvas.getContext('2d');
g.imageSmoothingEnabled = false;
const rect = (ctx, x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };

const TREES = [[1, 1], [38, 1], [1, 12], [38, 12], [1, 22], [38, 22], [3, 14], [36, 14], [12, 13], [28, 13], [9, 20], [31, 20], [2, 9], [37, 9], [14, 2], [25, 2], [34, 10], [5, 11], [23, 22], [13, 22]];
const HOUSE_COLORS = ['#d8a14a', '#c98b66', '#cfa8a0', '#b9b17a'];

function drawTree(ctx, tx, ty) {
  const x = tx * T; const y = ty * T;
  rect(ctx, x + 3, y + 5, 2, 3, '#6b4a2b');
  rect(ctx, x + 1, y + 1, 6, 5, '#2f7a3a');
  rect(ctx, x + 2, y, 4, 2, '#3a8f45');
}

function drawHouse(ctx, h) {
  const x = h.x * T; const y = h.y * T;
  const body = HOUSE_COLORS[h.id % HOUSE_COLORS.length];
  rect(ctx, x, y + 6, 3 * T, 2 * T - 6, body);
  rect(ctx, x - 1, y + 2, 3 * T + 2, 5, '#a8402f');
  rect(ctx, x + 2, y, 3 * T - 4, 3, '#a8402f');
  rect(ctx, x + 10, y + 10, 4, 6, '#5a3a22');
  rect(ctx, x + 4, y + 9, 3, 3, '#cfe8ff');
  rect(ctx, x + 17, y + 9, 3, 3, '#cfe8ff');
}

function drawBusiness(ctx, b) {
  const x = b.x * T; const y = b.y * T;
  const w = 4 * T; const hgt = 3 * T;
  if (b.type === 'farm') {
    for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) rect(ctx, x - 4 * T + k * T, y + r * T + 1, T - 1, T - 2, (k + r) % 2 ? '#d9c35a' : '#c7b24a');
    rect(ctx, x, y + 6, w, hgt - 6, '#c0503a');
    rect(ctx, x - 1, y + 1, w + 2, 6, '#8e2f22');
    rect(ctx, x + 12, y + 12, 8, 12, '#f1e6d2');
    rect(ctx, x + 12, y + 12, 8, 1, '#8e2f22');
  } else if (b.type === 'workshop') {
    rect(ctx, x, y + 5, w, hgt - 5, '#6f7f99');
    rect(ctx, x - 1, y + 2, w + 2, 4, '#46526a');
    rect(ctx, x + w - 8, y - 3, 4, 7, '#7a4b3a');
    rect(ctx, x + 12, y + 11, 8, 13, '#2f3a4e');
    rect(ctx, x + 3, y + 9, 5, 4, '#ffe28a');
  } else if (b.type === 'tavern') {
    rect(ctx, x, y + 5, w, hgt - 5, '#9a6a3a');
    rect(ctx, x - 1, y + 2, w + 2, 4, '#5c3a1c');
    rect(ctx, x + 12, y + 11, 8, 13, '#3d2814');
    rect(ctx, x + 2, y + 9, 5, 4, '#ffd36a');
    rect(ctx, x + 25, y + 9, 5, 4, '#ffd36a');
    rect(ctx, x + w - 3, y + 3, 3, 8, '#e8c25a');
  } else {
    rect(ctx, x, y + 5, w, hgt - 5, '#8a7a9a');
    rect(ctx, x - 1, y + 2, w + 2, 4, '#5a4a6a');
    rect(ctx, x + 12, y + 11, 8, 13, '#3a2c4a');
  }
}

function drawHall(ctx, gov) {
  const x = (gov.x - 3) * T; const y = (gov.y - 2) * T;
  rect(ctx, x, y + 10, 6 * T, 4 * T - 10, '#e8e2cf');
  rect(ctx, x - 2, y + 4, 6 * T + 4, 7, '#c9a227');
  rect(ctx, x + 6, y, 6 * T - 12, 5, '#c9a227');
  for (let k = 0; k < 5; k++) rect(ctx, x + 4 + k * 9, y + 13, 3, 13, '#fffdf2');
  rect(ctx, x + 21, y + 20, 6, 12, '#5a4a2a');
  rect(ctx, x + 23, y - 8, 1, 9, '#6b6b6b');
  rect(ctx, x + 24, y - 8, 6, 4, '#d94f4f');
}

function buildStatic() {
  const off = document.createElement('canvas');
  off.width = canvas.width; off.height = canvas.height;
  const c = off.getContext('2d');
  c.imageSmoothingEnabled = false;
  for (let ty = 0; ty < 24; ty++) for (let tx = 0; tx < 40; tx++) {
    rect(c, tx * T, ty * T, T, T, (tx * 7 + ty * 13) % 5 === 0 ? '#4a9241' : '#4f9a45');
  }
  const road = '#c2ab78';
  rect(c, 2 * T, 8 * T, 36 * T, T, road);
  rect(c, 2 * T, 15 * T, 36 * T, T, road);
  for (const vx of [15, 20, 26]) rect(c, vx * T, 8 * T, T, 8 * T, road);
  for (const b of S.businesses) rect(c, (b.x + 2) * T - 4, (b.y + 3) * T, 8, (8 - b.y - 3) * T, road);
  for (const [tx, ty] of TREES) drawTree(c, tx, ty);
  for (const h of S.houses) drawHouse(c, h);
  for (const b of S.businesses) drawBusiness(c, b);
  drawHall(c, S.gov);
  staticLayer = off;
}

function door(c) {
  return c.kind === 'home' ? { x: c.x + 1.5, y: c.y + 2.1 } : c.kind === 'hall' ? { x: S.gov.x, y: S.gov.y + 2.3 } : { x: c.x + 2, y: c.y + 3.2 };
}

function pos(c, t) {
  // follows the clock shown at the top: home overnight, commute 7-9, at work 9-17, commute home 17-19
  const hour = dayProgress() * 24;
  const wob = (k) => Math.sin(t * 0.7 + c.id * (k + 1)) * 0.35;
  const home = c.home ? door({ kind: 'home', ...c.home }) : { x: 20, y: 15.2 };
  if (!c.adult) {
    const a = t * 0.25 + c.id;
    return { x: home.x + Math.cos(a) * 2.2, y: home.y + 1.1 + Math.sin(a * 1.3) * 0.7, moving: true };
  }
  if (!c.job || !c.work) {
    const a = t * 0.12 + c.id * 2.1;
    return { x: 20 + Math.cos(a) * 6, y: 15.4 + Math.sin(a * 1.7) * 0.5, moving: true };
  }
  const w = c.job.type === 'gov' ? door({ kind: 'hall' }) : door({ kind: 'biz', ...c.work });
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  // small per-person head start so everyone does not leave the door in the same instant
  const lag = ((c.id * 7) % 10) / 10;
  if (hour < 7 + lag) return { ...home, x: home.x + wob(1), moving: false };
  if (hour < 9 + lag) { const p = lerp(home, w, (hour - 7 - lag) / 2); return { ...p, moving: true }; }
  if (hour < 17 + lag) return { x: w.x + wob(2), y: w.y + 0.2 + Math.abs(wob(3)) * 0.4, moving: false };
  if (hour < 19 + lag) { const p = lerp(w, home, (hour - 17 - lag) / 2); return { ...p, moving: true }; }
  return { ...home, x: home.x + wob(4), moving: false };
}

function drawPerson(ctx, c, p, t) {
  const x = Math.round(p.x * T); const y = Math.round(p.y * T);
  const shirt = c.isPresident ? '#f2c230' : c.sex === 'F' ? '#c75a9b' : '#4a7fd1';
  const step = p.moving && Math.floor(t * 4 + c.id) % 2 === 0 ? 1 : 0;
  if (!c.adult) {
    rect(ctx, x, y - 3, 2, 1, '#f0cba0');
    rect(ctx, x, y - 2, 2, 2, shirt);
    rect(ctx, x, y, 1, 1, '#333');
    rect(ctx, x + 1, y - step + (step ? 0 : 0), 1, 1, '#333');
    return;
  }
  rect(ctx, x, y - 5, 3, 2, c.isPresident ? '#f2c230' : '#f0cba0');
  if (c.isPresident) rect(ctx, x, y - 4, 3, 1, '#f0cba0');
  rect(ctx, x, y - 3, 3, 2, shirt);
  rect(ctx, x, y - 1, 1, 1 + step, '#2d2d3a');
  rect(ctx, x + 2, y - 1, 1, 2 - step, '#2d2d3a');
}

function frame() {
  if (S) {
    const key = JSON.stringify([S.businesses.map((b) => [b.id, b.x, b.y, b.type]), S.houses.length]);
    if (key !== staticKey) { staticKey = key; buildStatic(); }
    g.drawImage(staticLayer, 0, 0);
    const t = performance.now() / 1000;
    const drawn = [];
    for (const c of S.citizens) {
      const p = pos(c, t);
      drawn.push({ c, p });
    }
    drawn.sort((a, b) => a.p.y - b.p.y);
    hitTargets = [];
    for (const { c, p } of drawn) {
      drawPerson(g, c, p, t);
      hitTargets.push({ kind: 'person', c, x: p.x * T, y: p.y * T - 3 });
    }
    // day and night: dark right after a new day starts, bright in the middle
    const light = S.clock.paused ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * dayProgress());
    const dark = 0.5 * (1 - Math.min(1, light * 1.4));
    if (dark > 0.02) { g.fillStyle = `rgba(10,18,52,${dark.toFixed(3)})`; g.fillRect(0, 0, canvas.width, canvas.height); }
    // lit windows at night are not worth the extra drawing; the tint is enough
  }
  setTimeout(() => requestAnimationFrame(frame), 66);
}

function canvasPoint(ev) {
  const r = canvas.getBoundingClientRect();
  return { x: ((ev.clientX - r.left) / r.width) * canvas.width, y: ((ev.clientY - r.top) / r.height) * canvas.height, r };
}

function targetAt(pt) {
  let best = null;
  let bd = 7;
  for (const h of hitTargets) {
    const d = Math.hypot(h.x - pt.x, h.y - pt.y);
    if (d < bd) { bd = d; best = h; }
  }
  if (best) return { type: 'person', c: best.c };
  if (!S) return null;
  for (const b of S.businesses) if (pt.x >= b.x * T && pt.x <= (b.x + 4) * T && pt.y >= b.y * T && pt.y <= (b.y + 3) * T) return { type: 'biz', b };
  const hx = (S.gov.x - 3) * T; const hy = (S.gov.y - 2) * T;
  if (pt.x >= hx && pt.x <= hx + 6 * T && pt.y >= hy && pt.y <= hy + 4 * T) return { type: 'hall' };
  for (const h of S.houses) if (pt.x >= h.x * T && pt.x <= (h.x + 3) * T && pt.y >= h.y * T && pt.y <= (h.y + 2) * T) {
    const people = S.citizens.filter((c) => c.home && c.home.x === h.x && c.home.y === h.y).map((c) => c.name);
    return { type: 'home', people };
  }
  return null;
}

canvas.addEventListener('mousemove', (ev) => {
  const pt = canvasPoint(ev);
  const t = targetAt(pt);
  const tip = $('tip');
  if (!t) { tip.hidden = true; return; }
  let txt = '';
  if (t.type === 'person') txt = `${t.c.name}, ${t.c.age} · ${jobText(t.c)}`;
  if (t.type === 'biz') txt = `${t.b.name} · ${t.b.workers} working · wage ${price(t.b.wage)}/day`;
  if (t.type === 'hall') txt = `Town hall · treasury ${money(S.gov.cash)}`;
  if (t.type === 'home') txt = t.people.length ? `Home of ${t.people.join(', ')}` : 'Empty home';
  tip.textContent = txt;
  tip.hidden = false;
  tip.style.left = `${Math.min(pt.r.width - 10, (pt.x / canvas.width) * pt.r.width + 12)}px`;
  tip.style.top = `${(pt.y / canvas.height) * pt.r.height + 12}px`;
  tip.style.transform = pt.x > canvas.width * 0.65 ? 'translateX(-100%)' : 'none';
});
canvas.addEventListener('mouseleave', () => { $('tip').hidden = true; });
canvas.addEventListener('click', (ev) => {
  const t = targetAt(canvasPoint(ev));
  if (t && t.type === 'person') loadDetail(t.c.id);
});

// ---- wiring --------------------------------------------------------------------------------------

// explanation bubbles: hover on a computer, tap on a phone
const gtip = document.createElement('div');
gtip.className = 'gtip';
gtip.hidden = true;
document.body.appendChild(gtip);
function showTip(el) {
  gtip.textContent = el.dataset.tip;
  gtip.hidden = false;
  const r = el.getBoundingClientRect();
  const w = gtip.offsetWidth;
  gtip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  const below = r.bottom + 8;
  gtip.style.top = `${below + gtip.offsetHeight > window.innerHeight ? Math.max(8, r.top - gtip.offsetHeight - 8) : below}px`;
}
document.addEventListener('mouseover', (ev) => {
  const el = ev.target.closest && ev.target.closest('[data-tip]');
  if (el) showTip(el); else gtip.hidden = true;
});
document.addEventListener('click', (ev) => {
  const el = ev.target.closest && ev.target.closest('[data-tip]');
  if (el && window.matchMedia('(hover: none)').matches) showTip(el); else if (!el) gtip.hidden = true;
});
window.addEventListener('scroll', () => { gtip.hidden = true; }, { passive: true });

$('people').addEventListener('click', (ev) => {
  const row = ev.target.closest('.person');
  if (row) loadDetail(Number(row.dataset.id));
});
$('dClose').addEventListener('click', () => { selected = null; $('detail').hidden = true; renderPeople(); });
$('btnPause').addEventListener('click', () => control(S && S.clock.paused ? 'resume' : 'pause'));
$('btnTick').addEventListener('click', () => {
  if (confirm('Run one colony day right now? The usual schedule continues afterwards.')) control('tick');
});

(async () => {
  await refresh();
  await refreshSlow();
  setInterval(refresh, 5000);
  setInterval(refreshSlow, 30000);
  setInterval(() => { if (S) renderTop(); }, 1000);
  requestAnimationFrame(frame);
})();
