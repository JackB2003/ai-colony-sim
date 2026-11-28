import { CFG } from './config.js';
import { totalMoney } from './world.js';

const YEAR = CFG.daysPerYear;
export const isAdult = (c) => c.age / YEAR >= CFG.adultAgeYears;

export function gini(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const n = v.length;
  const sum = v.reduce((a, b) => a + b, 0);
  if (n === 0 || sum <= 0) return 0;
  let acc = 0;
  v.forEach((x, i) => { acc += (i + 1) * x; });
  return (2 * acc) / (n * sum) - (n + 1) / n;
}

export function computeStats(w) {
  const alive = w.citizens.filter((c) => c.alive);
  const adults = alive.filter(isAdult);
  const employed = adults.filter((c) => c.job);
  const cash = adults.map((c) => c.cash).sort((a, b) => a - b);
  const median = cash.length ? cash[Math.floor(cash.length / 2)] : 0;
  const t = w.today;
  return {
    day: w.day,
    population: alive.length,
    adults: adults.length,
    employed: employed.length,
    unemployment: adults.length ? 1 - employed.length / adults.length : 0,
    avgCash: adults.length ? cash.reduce((a, b) => a + b, 0) / adults.length : 0,
    medianCash: median,
    gini: gini(cash),
    moneySupply: totalMoney(w),
    treasury: w.gov.cash,
    foodPrice: w.market.food.price,
    goodsPrice: w.market.goods.price,
    servicesPrice: w.market.services.price,
    avgWage: employed.length ? employed.reduce((a, c) => a + c.wage, 0) / employed.length : 0,
    gdp: t.sales || 0,
    incomeTax: w.gov.incomeTax,
    salesTax: w.gov.salesTax,
    hungry: alive.filter((c) => c.hunger > 0).length,
    births: t.births || 0,
    deaths: t.deaths || 0,
    homeless: adults.filter((c) => c.houseId == null).length,
    govSpend: (t.govWages || 0) + (t.benefits || 0) + (t.houseBuild || 0) + (t.publicWorks || 0),
    govRevenue: (t.incomeTax || 0) + (t.salesTax || 0) + (t.rent || 0),
  };
}
