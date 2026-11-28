// The live colony: runs one colony day per TICK_MS (default one real hour), saves everything to
// SQLite, and serves the viewer plus a small API. Binds to loopback only. Set COLONY_READ_ONLY=1 to
// serve a public, watch-only viewer: the Pause / Resume / Next day endpoint is then refused.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRng } from './rng.js';
import { createWorld } from './world.js';
import { tick } from './engine.js';
import { makeDefaultResolver } from './decisions.js';
import { computeStats } from './stats.js';
import { citizenHistory, getMeta, hasReport, hasSnapshot, listReports, loadState, openDb, saveDay, saveReport, setMeta, snapshotDay } from './db.js';
import { gatherWeek, narrationPrompt, NARRATOR_SYSTEM, plainReport } from './report.js';
import { makeAiResolver } from './ai.js';
import { CFG } from './config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3033);
const TICK_MS = Number(process.env.TICK_MS || 60 * 60 * 1000);
const MAX_DAYS = Number(process.env.MAX_DAYS || 730);
const DB_PATH = process.env.COLONY_DB || path.join(ROOT, 'data', 'colony.db');
const AI_ON = process.env.COLONY_AI !== 'off';
const READ_ONLY = process.env.COLONY_READ_ONLY === '1';
// Hosts the viewer may be reached under; anything else is refused (DNS rebinding). Add your domain
// with ALLOWED_HOSTS=colony.example.com when serving behind a reverse proxy.
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', ...String(process.env.ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = openDb(DB_PATH);

// ---- load or create the colony ----------------------------------------------

let world;
let rng;
const saved = loadState(db);
if (saved) {
  world = saved.world;
  rng = makeRng(saved.rngState);
  console.log(`resumed colony at day ${world.day}`);
} else {
  const seed = Number(process.env.COLONY_SEED || (Date.now() % 1000000));
  setMeta(db, 'seed', seed);
  rng = makeRng(seed);
  world = createWorld(rng);
  saveDay(db, world, rng.state(), computeStats(world), [
    { day: 0, kind: 'founding', citizenId: null, text: `The colony was founded with ${world.citizens.length} people.` },
  ]);
  console.log(`created a new colony (seed ${seed})`);
}

if (!hasSnapshot(db, world.day)) snapshotDay(db, world);

const plain = makeDefaultResolver(rng);
const ai = AI_ON ? makeAiResolver({ db, fallback: plain, getDay: () => world.day }) : null;
const resolve = ai ? ai.resolve : plain;

// ---- weekly report -------------------------------------------------------------

const REPORT_DAYS = Number(process.env.REPORT_DAYS || 7);

async function writeReport(toDay) {
  if (hasReport(db, toDay)) return;
  const fromDay = Math.max(1, toDay - REPORT_DAYS + 1);
  const names = Object.fromEntries(world.citizens.map((c) => [c.id, c.name]));
  const facts = gatherWeek(db, fromDay, toDay);
  let text = null;
  let source = 'rule';
  let note = null;
  if (ai) {
    const r = await ai.narrate(narrationPrompt(facts, names), NARRATOR_SYSTEM);
    if (r.text) { text = r.text; source = 'ai'; } else note = r.note;
  }
  if (!text) text = plainReport(facts, names);
  saveReport(db, { fromDay, toDay, text, source, note });
  console.log(`report for days ${fromDay}-${toDay} written (${source}${note ? ': ' + note : ''})`);
}

// ---- the clock ---------------------------------------------------------------

let clock = getMeta(db, 'clock', null) || { paused: false, pauseReason: null, nextTickAt: Date.now() + TICK_MS, lastError: null };
const saveClock = () => setMeta(db, 'clock', clock);
saveClock();

let ticking = false;
let timer = null;

async function runTick(reason) {
  if (ticking) return false;
  ticking = true;
  try {
    const events = [];
    await tick(world, rng, resolve, (kind, citizenId, text, data) => events.push({ day: world.day, kind, citizenId, text, data }));
    // events carry the day the tick produced them on; world.day was advanced inside tick
    for (const e of events) e.day = world.day;
    saveDay(db, world, rng.state(), computeStats(world), events);
    clock.lastError = null;
    if (world.day % REPORT_DAYS === 0 || world.day >= MAX_DAYS) {
      try { await writeReport(world.day); } catch (e) { console.error('report failed', e.message); }
    }
    if (world.day >= MAX_DAYS) {
      clock.paused = true;
      clock.pauseReason = `Reached day ${MAX_DAYS} (${(MAX_DAYS / CFG.daysPerYear).toFixed(0)} colony years). Paused for evaluation.`;
    }
    console.log(`day ${world.day} done (${reason}), population ${computeStats(world).population}`);
    return true;
  } catch (err) {
    // a failed day is not saved; pause rather than loop on the same error
    clock.paused = true;
    clock.pauseReason = `Stopped by an error on day ${world.day + 1}: ${err.message}`;
    clock.lastError = err.stack || err.message;
    console.error('tick failed', err);
    // the in-memory world may be half-updated, so reload the last saved day
    const again = loadState(db);
    if (again) { world = again.world; rng = makeRng(again.rngState); }
    return false;
  } finally {
    ticking = false;
    clock.nextTickAt = Date.now() + TICK_MS;
    saveClock();
  }
}

function schedule() {
  clearTimeout(timer);
  if (clock.paused) return;
  const wait = Math.max(1000, clock.nextTickAt - Date.now());
  timer = setTimeout(async () => {
    await runTick('clock');
    schedule();
  }, wait);
}
schedule();

// reports for any finished week that has none yet (for example from before reports existed)
(async () => {
  try {
    for (let d = REPORT_DAYS; d <= world.day; d += REPORT_DAYS) await writeReport(d);
  } catch (e) { console.error('report backfill failed', e.message); }
})();

// ---- the API -----------------------------------------------------------------

const citizenView = (c) => {
  const biz = c.job && c.job.type === 'biz' ? world.businesses.find((b) => b.id === c.job.id) : null;
  const house = world.houses.find((h) => h.id === c.houseId);
  return {
    id: c.id, name: c.name, sex: c.sex, age: Math.floor(c.age / CFG.daysPerYear), adult: c.age / CFG.daysPerYear >= CFG.adultAgeYears,
    alive: c.alive, cash: Math.round(c.cash), wage: Math.round(c.wage * 10) / 10, hunger: c.hunger,
    job: !c.job ? null : { type: c.job.type, role: c.job.role, name: c.job.type === 'gov' ? 'Town hall' : biz ? biz.name : null },
    work: c.job ? (c.job.type === 'gov' ? { x: world.gov.x, y: world.gov.y } : biz ? { x: biz.x, y: biz.y } : null) : null,
    home: house ? { x: house.x, y: house.y } : null,
    partnerId: c.partnerId, guardianId: c.guardianId, expecting: c.pregnantUntil != null,
    isPresident: world.gov.presidentId === c.id, traits: c.traits,
  };
};

function stateView() {
  const stat = computeStats(world);
  return {
    serverTime: Date.now(), tickMs: TICK_MS, maxDays: MAX_DAYS, readOnly: READ_ONLY,
    day: world.day, year: Math.floor(world.day / CFG.daysPerYear) + 1, dayOfYear: (world.day % CFG.daysPerYear) + 1,
    // In read-only mode error details stay in the server log, not on a public page.
    clock: { paused: clock.paused, pauseReason: READ_ONLY && String(clock.pauseReason || '').startsWith('Stopped by an error') ? 'Paused after an error.' : clock.pauseReason, nextTickAt: clock.nextTickAt, ticking, lastError: READ_ONLY ? (clock.lastError ? 'error' : null) : clock.lastError ? String(clock.lastError).split('\n')[0] : null },
    gov: { cash: Math.round(world.gov.cash), incomeTax: world.gov.incomeTax, salesTax: world.gov.salesTax, presidentId: world.gov.presidentId, x: world.gov.x, y: world.gov.y, infrastructure: Math.round(world.infrastructure) },
    market: Object.fromEntries(Object.entries(world.market).map(([k, v]) => [k, { price: Math.round(v.price * 100) / 100, base: Math.round(world.basePrice[k] * 100) / 100 }])),
    businesses: world.businesses.map((b) => ({ id: b.id, type: b.type, name: b.name, x: b.x, y: b.y, ownerId: b.ownerId, cash: Math.round(b.cash), wage: Math.round(b.wage * 10) / 10, workers: world.citizens.filter((c) => c.alive && c.job && c.job.type === 'biz' && c.job.id === b.id).length })),
    houses: world.houses.map((h) => ({ id: h.id, x: h.x, y: h.y })),
    citizens: world.citizens.filter((c) => c.alive).map(citizenView),
    stat,
    ai: ai ? ai.status() : { disabled: true },
    map: CFG.map,
  };
}

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function handleApi(req, res, url) {
  if (req.method === 'POST' && url.pathname === '/api/control') {
    if (READ_ONLY) return json(res, 403, { error: 'This viewer is read-only.' });
    if (req.headers['x-requested-with'] !== 'colony') return json(res, 403, { error: 'missing header' });
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 2000) req.destroy(); });
    req.on('end', async () => {
      let action = null;
      try { action = JSON.parse(body).action; } catch { /* ignore */ }
      if (action === 'pause') { clock.paused = true; clock.pauseReason = 'Paused by you.'; saveClock(); clearTimeout(timer); }
      else if (action === 'resume') {
        if (world.day >= MAX_DAYS) return json(res, 409, { error: `Already at the ${MAX_DAYS}-day limit.` });
        clock.paused = false; clock.pauseReason = null; clock.nextTickAt = Date.now() + TICK_MS; saveClock(); schedule();
      } else if (action === 'tick') { await runTick('manual'); schedule(); }
      else return json(res, 400, { error: 'unknown action' });
      return json(res, 200, stateView().clock);
    });
    return;
  }
  if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' });
  if (url.pathname === '/api/state') return json(res, 200, stateView());
  if (url.pathname === '/api/stats') {
    const rows = db.prepare('SELECT json FROM stats ORDER BY day').all().map((r) => JSON.parse(r.json));
    return json(res, 200, rows);
  }
  if (url.pathname === '/api/events') {
    const limit = Math.min(200, Number(url.searchParams.get('limit') || 60));
    const rows = db.prepare("SELECT day, kind, citizen_id AS citizenId, text FROM events WHERE kind NOT IN ('decision','hired','left_job','moved_job') ORDER BY id DESC LIMIT ?").all(limit);
    return json(res, 200, rows);
  }
  if (url.pathname === '/api/decisions') {
    const limit = Math.min(100, Number(url.searchParams.get('limit') || 25));
    const rows = db.prepare("SELECT d.day, d.kind, d.citizen_id AS citizenId, d.choice, d.reason, d.source, d.note FROM decisions d ORDER BY d.id DESC LIMIT ?").all(limit);
    const names = Object.fromEntries(world.citizens.map((c) => [c.id, c.name]));
    return json(res, 200, rows.map((r) => ({ ...r, name: names[r.citizenId] || null })));
  }
  if (url.pathname === '/api/reports') {
    return json(res, 200, listReports(db, Math.min(60, Number(url.searchParams.get('limit') || 20))));
  }
  const hm = url.pathname.match(/^\/api\/citizen\/(\d+)\/history$/);
  if (hm) return json(res, 200, citizenHistory(db, Number(hm[1])));
  const m = url.pathname.match(/^\/api\/citizen\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const c = world.citizens.find((x) => x.id === id);
    if (!c) return json(res, 404, { error: 'not found' });
    const memory = db.prepare("SELECT day, text FROM events WHERE citizen_id = ? AND kind NOT IN ('decision') ORDER BY id DESC LIMIT 15").all(id);
    const decisions = db.prepare('SELECT day, kind, choice, reason, source FROM decisions WHERE citizen_id = ? ORDER BY id DESC LIMIT 10').all(id);
    const partner = c.partnerId != null ? world.citizens.find((x) => x.id === c.partnerId) : null;
    const kids = world.citizens.filter((x) => x.alive && x.parents.includes(c.id)).map((x) => x.name);
    return json(res, 200, { ...citizenView(c), partner: partner ? partner.name : null, children: kids, memory, decisions });
  }
  return json(res, 404, { error: 'not found' });
}

// ---- static files ------------------------------------------------------------

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png' };
const PUBLIC = path.join(ROOT, 'public');

const server = http.createServer((req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (!ALLOWED_HOSTS.has(host)) { res.writeHead(421, { 'content-type': 'text/plain' }); return res.end('unknown host'); }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    try { return handleApi(req, res, url); } catch (e) { return json(res, 500, { error: e.message }); }
  }
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => console.log(`ai-colony listening on 127.0.0.1:${PORT}, one day every ${Math.round(TICK_MS / 1000)}s, AI ${AI_ON ? 'on' : 'off'}${READ_ONLY ? ', read-only' : ''}`));

const stop = () => { clearTimeout(timer); server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
