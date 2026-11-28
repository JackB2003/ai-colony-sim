// Who holds the money over time: node scripts/flows.js --days 200 --every 10 --seed 1
import { makeRng } from '../src/rng.js';
import { createWorld } from '../src/world.js';
import { tick } from '../src/engine.js';
import { makeDefaultResolver } from '../src/decisions.js';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const days = Number(opt('days', 200));
const every = Number(opt('every', 10));
const rng = makeRng(Number(opt('seed', 1)));
const w = createWorld(rng);
const resolve = makeDefaultResolver(rng);
const f = (x) => String(Math.round(x)).padStart(5);
console.log('day  workers owners jobless  farmCash shopCash treasury | gov: wages  benef  works  inTax salTax  rent | sales  pop');
let acc = { govWages: 0, benefits: 0, publicWorks: 0, incomeTax: 0, salesTax: 0, rent: 0, sales: 0 };
for (let i = 0; i < days; i++) {
  await tick(w, rng, resolve, () => {});
  for (const k of Object.keys(acc)) acc[k] += w.today[k] || 0;
  if (w.day % every === 0) {
    const al = w.citizens.filter((c) => c.alive);
    const owners = new Set(w.businesses.map((b) => b.ownerId));
    const sum = (a) => a.reduce((x, c) => x + c.cash, 0);
    const workers = al.filter((c) => c.job && !owners.has(c.id));
    const own = al.filter((c) => owners.has(c.id));
    const jobless = al.filter((c) => !c.job && c.age / 365 >= 16);
    const dd = (k) => f(acc[k] / every);
    console.log(String(w.day).padStart(3), f(sum(workers)), f(sum(own)), f(sum(jobless)), '  ', f(w.businesses[0].cash), f(w.businesses[1].cash), f(w.gov.cash), '|     ',
      dd('govWages'), dd('benefits'), dd('publicWorks'), dd('incomeTax'), dd('salesTax'), dd('rent'), '|', dd('sales'), String(al.length).padStart(4),
      ` emp ${workers.length}+${own.length} jobless ${jobless.length}`);
    acc = { govWages: 0, benefits: 0, publicWorks: 0, incomeTax: 0, salesTax: 0, rent: 0, sales: 0 };
  }
}
