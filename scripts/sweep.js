// Runs many seeds and prints one line each plus an average: node scripts/sweep.js --seeds 12 --days 730
import { makeRng } from '../src/rng.js';
import { createWorld } from '../src/world.js';
import { tick } from '../src/engine.js';
import { makeDefaultResolver } from '../src/decisions.js';
import { computeStats } from '../src/stats.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const seeds = opt('seeds', 12);
const days = opt('days', 730);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const f = (x, d = 1) => Number(x).toFixed(d);

const rows = [];
for (let seed = 1; seed <= seeds; seed++) {
  const rng = makeRng(seed);
  const w = createWorld(rng);
  const resolve = makeDefaultResolver(rng);
  const late = [];
  let starved = 0;
  let crashed = null;
  try {
    for (let i = 0; i < days; i++) {
      await tick(w, rng, resolve, (kind, id, text, data) => { if (kind === 'death' && data.cause === 'starved') starved++; });
      if (w.day > days / 2) late.push(computeStats(w));
    }
  } catch (e) { crashed = e.message; }
  const last = computeStats(w);
  rows.push({
    seed, pop: last.population, unemp: avg(late.map((s) => s.unemployment)) * 100,
    gini: avg(late.map((s) => s.gini)), inc: last.incomeTax * 100, sal: last.salesTax * 100,
    treasury: last.treasury, starved, svc: last.servicesPrice, goods: last.goodsPrice, food: last.foodPrice,
    biz: w.businesses.length, crashed,
  });
}
console.log('seed  pop unemp% gini  inc/sal  treasury starved  food goods  svc  biz');
for (const r of rows) {
  console.log(String(r.seed).padStart(4), String(r.pop).padStart(4), f(r.unemp, 0).padStart(6), f(r.gini, 2).padStart(5),
    `${f(r.inc, 0)}/${f(r.sal, 0)}`.padStart(8), f(r.treasury, 0).padStart(8), String(r.starved).padStart(7),
    f(r.food, 1).padStart(5), f(r.goods, 1).padStart(5), f(r.svc, 1).padStart(5), String(r.biz).padStart(4), r.crashed || '');
}
console.log(`avg: pop ${f(avg(rows.map((r) => r.pop)))}  unemp(2nd year) ${f(avg(rows.map((r) => r.unemp)))}%  gini ${f(avg(rows.map((r) => r.gini)), 2)}  starved ${f(avg(rows.map((r) => r.starved)))}  taxes at cap ${rows.filter((r) => r.inc >= 24.9).length}/${rows.length}  extinct ${rows.filter((r) => r.pop === 0).length}`);
