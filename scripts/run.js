// Headless run: node scripts/run.js --days 730 --seed 1 [--save data/colony.db] [--events]
import { makeRng } from '../src/rng.js';
import { createWorld } from '../src/world.js';
import { tick } from '../src/engine.js';
import { makeDefaultResolver } from '../src/decisions.js';
import { computeStats } from '../src/stats.js';
import { openDb, saveDay } from '../src/db.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const days = Number(opt('days', 730));
const seed = Number(opt('seed', 1));
const savePath = opt('save', null);
const showEvents = args.includes('--events');
const every = Number(opt('every', 30));

const rng = makeRng(seed);
const world = createWorld(rng);
const resolve = makeDefaultResolver(rng);
const db = savePath ? openDb(savePath) : null;

const f = (x, d = 1) => Number(x).toFixed(d);
const rows = [];
const allEvents = [];

const t0 = Date.now();
for (let i = 0; i < days; i++) {
  const events = [];
  const emit = (kind, citizenId, text, data) => events.push({ day: world.day, kind, citizenId, text, data });
  await tick(world, rng, resolve, emit);
  const stat = computeStats(world);
  allEvents.push(...events);
  if (db) saveDay(db, world, rng.state(), stat, events);
  if (world.day % every === 0 || world.day === days) rows.push(stat);
}
const ms = Date.now() - t0;

console.log(`seed ${seed}, ${days} days in ${ms} ms`);
console.log('day  pop emp% unemp  avgCash gini  money  treasury  food goods svc  wage  gdp  tax(inc/sal)  hungry homeless');
for (const s of rows) {
  console.log(
    String(s.day).padStart(3),
    String(s.population).padStart(4),
    f((1 - s.unemployment) * 100, 0).padStart(4),
    f(s.unemployment * 100, 0).padStart(5),
    f(s.avgCash, 0).padStart(8),
    f(s.gini, 2).padStart(5),
    f(s.moneySupply, 0).padStart(6),
    f(s.treasury, 0).padStart(8),
    f(s.foodPrice, 2).padStart(5),
    f(s.goodsPrice, 1).padStart(6),
    f(s.servicesPrice, 1).padStart(5),
    f(s.avgWage, 1).padStart(5),
    f(s.gdp, 0).padStart(4),
    `${f(s.incomeTax * 100, 0)}/${f(s.salesTax * 100, 0)}`.padStart(8),
    String(s.hungry).padStart(7),
    String(s.homeless).padStart(8),
  );
}

const kinds = {};
for (const e of allEvents) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
console.log('\nevents:', kinds);
if (showEvents) for (const e of allEvents.filter((x) => x.kind !== 'decision')) console.log(`day ${e.day}: ${e.text}`);
