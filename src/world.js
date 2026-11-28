import { CFG, FIRST_NAMES } from './config.js';

const TRAIT_KEYS = ['ambition', 'thrift', 'sociability', 'risk', 'kindness'];

export function randomTraits(rng) {
  const t = {};
  for (const k of TRAIT_KEYS) t[k] = Math.round(rng.next() * 100) / 100;
  return t;
}

export function blendTraits(rng, a, b) {
  const t = {};
  for (const k of TRAIT_KEYS) {
    const base = (a[k] + b[k]) / 2 + (rng.next() - 0.5) * 0.3;
    t[k] = Math.round(Math.min(1, Math.max(0, base)) * 100) / 100;
  }
  return t;
}

export function describeTraits(t) {
  const words = [];
  if (t.ambition > 0.7) words.push('driven');
  if (t.ambition < 0.3) words.push('content with little');
  if (t.thrift > 0.7) words.push('careful with money');
  if (t.thrift < 0.3) words.push('a spender');
  if (t.sociability > 0.7) words.push('outgoing');
  if (t.sociability < 0.3) words.push('keeps to themself');
  if (t.risk > 0.7) words.push('a risk taker');
  if (t.risk < 0.3) words.push('cautious');
  if (t.kindness > 0.7) words.push('generous');
  if (t.kindness < 0.3) words.push('hard-nosed');
  return words.length ? words.join(', ') : 'even-tempered';
}

export function newId(w) {
  w.nextId += 1;
  return w.nextId;
}

export function pickName(w, rng) {
  const used = new Set(w.citizens.map((c) => c.name.split(' ')[0]));
  const free = FIRST_NAMES.filter((n) => !used.has(n));
  const first = free.length ? rng.pick(free) : rng.pick(FIRST_NAMES);
  return free.length ? first : `${first} ${w.nextId}`;
}

export function addHouse(w) {
  const n = w.houses.length;
  const perRow = 6;
  const h = { id: newId(w), x: 8 + (n % perRow) * 5, y: 17 + Math.floor(n / perRow) * 4, builtDay: w.day };
  w.houses.push(h);
  return h;
}

export const needPerDay = (product) =>
  product === 'food' ? CFG.foodPerDay : 1 / CFG.wants[product].every;

// What one adult needs to get by in a day, in money, at the given prices.
export function livingWageAt(prices, salesTax, incomeTax, rent) {
  const t = 1 + salesTax;
  let spend = rent / 2;
  for (const p of CFG.products) spend += prices[p] * t * needPerDay(p);
  return (CFG.livingWageMargin * spend) / (1 - incomeTax);
}

// Starting prices: set so that a worker's output sells for `markup` times the living wage.
// Iterated because the living wage itself depends on prices.
export function calibratePrices() {
  const lw = CFG.numeraireWage;
  const prices = {};
  for (const type of Object.values(CFG.types)) prices[type.product] = (CFG.markup * lw) / type.outputPerWorker;
  return { prices, lw, rent: CFG.rentFrac * lw };
}

export function createWorld(rng) {
  const { prices, lw, rent } = calibratePrices();
  const w = {
    day: 0,
    nextId: 0,
    startMoney: 0,
    citizens: [],
    businesses: [],
    houses: [],
    infrastructure: 0,
    lw0: lw,
    rent,
    basePrice: { ...prices },
    gov: {
      cash: CFG.startTreasuryDays * lw,
      incomeTax: CFG.startTax.income,
      salesTax: CFG.startTax.sales,
      baseWage: lw,
      presidentId: null,
      outlayAvg: lw * 3,
      revenueAvg: lw * 3.5,
      spendAvg: lw * 3,
      x: 20,
      y: 12,
    },
    market: {},
    today: {},
  };

  const people = CFG.startAdults + CFG.startChildren;
  for (const p of CFG.products) {
    const demand = p === 'food' ? people * needPerDay(p) : CFG.startAdults * needPerDay(p);
    w.market[p] = { price: prices[p], avgDemand: demand, ratio: 1.2, supplyPre: demand };
  }

  for (let i = 0; i < CFG.startAdults; i++) {
    const id = newId(w);
    const ageYears = rng.int(CFG.startAdultAgeYears[0], CFG.startAdultAgeYears[1]);
    w.citizens.push({
      id, name: pickName(w, rng), sex: i % 2 === 0 ? 'F' : 'M',
      age: ageYears * CFG.daysPerYear + rng.int(0, 364), alive: true, cash: CFG.startCashDays * lw,
      job: null, wage: 0, houseId: null, partnerId: null, parents: [], guardianId: null,
      hunger: 0, wants: { goods: rng.next(), services: rng.next() },
      pregnantUntil: null, nextChildCheck: 0, traits: randomTraits(rng),
      bornDay: -(ageYears * CFG.daysPerYear),
    });
  }
  // a few children, each looked after by one of the first adults
  for (let i = 0; i < CFG.startChildren; i++) {
    const guardian = w.citizens[(i * 3) % CFG.startAdults];
    const ageYears = rng.int(1, 12);
    const id = newId(w);
    w.citizens.push({
      id, name: pickName(w, rng), sex: rng.chance(0.5) ? 'F' : 'M',
      age: ageYears * CFG.daysPerYear + rng.int(0, 364), alive: true, cash: 0,
      job: null, wage: 0, houseId: null, partnerId: null, parents: [guardian.id], guardianId: guardian.id,
      hunger: 0, wants: { goods: 0, services: 0 }, pregnantUntil: null, nextChildCheck: 0,
      traits: randomTraits(rng), bornDay: -(ageYears * CFG.daysPerYear),
    });
  }

  // businesses, one of each kind, owned by the first three adults
  const adults = w.citizens.slice(0, CFG.startAdults);
  const owners = [adults[0], adults[1], adults[2]];
  const kinds = ['farm', 'workshop', 'tavern'];
  kinds.forEach((kind, i) => {
    const t = CFG.types[kind];
    const demand = w.market[t.product].avgDemand;
    const staffWanted = Math.max(1, Math.ceil((demand * CFG.staffMargin) / t.outputPerWorker));
    w.businesses.push({
      id: newId(w), type: kind, name: ['Greenfield Farm', 'Main Street Workshop', 'The Rusty Spoon'][i],
      product: t.product, ownerId: owners[i].id, cash: CFG.businessCashDays * lw, wage: w.gov.baseWage, premium: 0,
      target: staffWanted, maxStaff: t.maxStaff, outputPerWorker: t.outputPerWorker,
      inventory: t.product === 'services' ? 0 : demand * (t.product === 'food' ? 1.5 : 3),
      distress: 0, soldToday: 0, x: 6 + i * 13, y: 5,
    });
  });

  // starting jobs: owners work their own business, others fill the rest
  const free = adults.slice(3);
  w.businesses.forEach((b, i) => {
    owners[i].job = { type: 'biz', id: b.id, role: 'owner' };
    owners[i].wage = b.wage;
    for (let k = 1; k < b.target; k++) {
      const c = free.shift();
      if (!c) break;
      c.job = { type: 'biz', id: b.id, role: 'worker' };
      c.wage = b.wage;
    }
  });
  const pres = free.shift();
  pres.job = { type: 'gov', role: 'president' };
  pres.wage = w.gov.baseWage * 2;
  w.gov.presidentId = pres.id;
  const clerks = Math.max(1, Math.round(CFG.startAdults * CFG.govShareOfAdults));
  for (let k = 0; k < clerks; k++) {
    const c = free.shift();
    if (!c) break;
    c.job = { type: 'gov', role: 'clerk' };
    c.wage = w.gov.baseWage;
  }

  // homes: spread everyone out, children join their guardian
  const houseCount = Math.ceil(people / 3.2);
  for (let i = 0; i < houseCount; i++) addHouse(w);
  adults.forEach((c, i) => { c.houseId = w.houses[i % houseCount].id; });
  for (const c of w.citizens) if (c.guardianId != null) c.houseId = w.citizens.find((g) => g.id === c.guardianId).houseId;

  w.startMoney = totalMoney(w);
  return w;
}

export function totalMoney(w) {
  let t = w.gov.cash;
  for (const c of w.citizens) t += c.cash;
  for (const b of w.businesses) t += b.cash;
  return t;
}
