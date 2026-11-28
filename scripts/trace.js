// Day-by-day look at the food market: node scripts/trace.js --days 40 --seed 1
import { makeRng } from '../src/rng.js';
import { createWorld } from '../src/world.js';
import { tick } from '../src/engine.js';
import { makeDefaultResolver } from '../src/decisions.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const days = Number(opt('days', 40));
const from = Number(opt('from', 1));
const rng = makeRng(Number(opt('seed', 1)));
const w = createWorld(rng);
const resolve = makeDefaultResolver(rng);
const f = (x, d = 1) => Number(x).toFixed(d);
for (let i = 0; i < days; i++) {
  const ev = [];
  await tick(w, rng, resolve, (k, id, t) => ev.push(`${k}: ${t}`));
  const farm = w.businesses[Number(opt('biz', 0))] || w.businesses[0];
  const staff = w.citizens.filter((c) => c.alive && c.job && c.job.type === 'biz' && c.job.id === farm.id).length;
  const alive = w.citizens.filter((c) => c.alive).length;
  if (w.day >= from) console.log(
    `d${w.day} pop${alive} farmStaff${staff}/${farm.target} inv${f(farm.inventory)} price${f(w.market[farm.product].price, 2)} ratio${f(w.market[farm.product].ratio || 0, 2)} demand${f(w.market[farm.product].avgDemand)} farmCash${f(farm.cash, 0)} wage${f(farm.wage)} gov${f(w.gov.cash, 0)}`,
    ev.filter((e) => !e.startsWith('decision')).join(' | '),
  );
}
