// A small real trial of the AI layer: one call of each kind, run on your Claude subscription login.
// node scripts/ai-test.js   (uses a throwaway database; prints answers, time, tokens and plan usage)
import { rmSync } from 'node:fs';
import { makeRng } from '../src/rng.js';
import { createWorld } from '../src/world.js';
import { tick } from '../src/engine.js';
import { makeDefaultResolver } from '../src/decisions.js';
import { openDb, saveDay } from '../src/db.js';
import { computeStats } from '../src/stats.js';
import { makeAiResolver } from '../src/ai.js';

const path = 'data/ai-test.db';
for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
const db = openDb(path);
const rng = makeRng(3);
const world = createWorld(rng);
const fallback = makeDefaultResolver(rng);
const ai = makeAiResolver({ db, fallback, getDay: () => world.day, config: { dailyCap: 20 } });

// let a little life happen first so memories exist
for (let i = 0; i < 40; i++) {
  const events = [];
  await tick(world, rng, fallback, (kind, citizenId, text) => events.push({ day: world.day, kind, citizenId, text }));
  saveDay(db, world, rng.state(), computeStats(world), events);
}

const adults = world.citizens.filter((c) => c.alive && c.age / 365 >= 16);
const me = adults[0];
const summary = (c) => ({ id: c.id, name: c.name, age: Math.floor(c.age / 365), traits: c.traits, cash: Math.round(c.cash), job: c.job ? `${c.job.role}` : 'unemployed', wage: Math.round(c.wage), partner: null, children: 0, owns: [] });
const cands = adults.filter((c) => c.traits.ambition >= 0.5).slice(0, 3).map((c) => ({ id: c.id, label: c.name, traits: c.traits }));

const trials = [
  ['vote', { voter: summary(me), options: cands, incumbentId: world.gov.presidentId }],
  ['set_taxes', { president: summary(me), treasury: world.gov.cash, dailyOutlay: world.gov.outlayAvg, dailyRevenue: world.gov.revenueAvg, incomeTax: world.gov.incomeTax, salesTax: world.gov.salesTax, unemployment: 0.1, hungry: 0, avgCashDays: 2 }],
  ['have_child', { citizen: summary(me), partner: summary(adults[1]), householdCash: 300, hasIncome: true }],
  ['found_business', { citizen: summary(me), options: [{ id: 'tavern', label: 'new tavern', margin: 6 }, { id: 'farm', label: 'new farm', margin: 2 }] }],
];
for (const [kind, ctx] of trials) {
  const t = Date.now();
  const ans = await ai.resolve(kind, ctx);
  console.log(`${kind.padEnd(15)} -> ${JSON.stringify(ans.choice)}  "${ans.reason}"  (${Date.now() - t} ms)`);
}
const s = ai.status();
console.log('\nstatus:', JSON.stringify({ callsToday: s.callsToday, paused: s.paused, usage: s.usage, lastError: s.lastError, total: s.total }));
const rows = db.prepare('SELECT kind, source, note FROM decisions').all();
console.log('logged decisions:', rows.map((r) => `${r.kind}:${r.source}${r.note ? '(' + r.note + ')' : ''}`).join(', '));
