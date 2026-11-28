import { CFG } from './config.js';
import { addHouse, blendTraits, livingWageAt, needPerDay, newId, pickName, totalMoney } from './world.js';
import { isAdult } from './stats.js';

const YEAR = CFG.daysPerYear;
const ageYears = (c) => c.age / YEAR;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const alive = (w) => w.citizens.filter((c) => c.alive);
const adultsOf = (w) => alive(w).filter(isAdult);
const byId = (w, id) => w.citizens.find((c) => c.id === id);
const bizById = (w, id) => w.businesses.find((b) => b.id === id);
const staffOf = (w, b) => alive(w).filter((c) => c.job && c.job.type === 'biz' && c.job.id === b.id);
const govStaff = (w) => alive(w).filter((c) => c.job && c.job.type === 'gov');
const occupants = (w, h) => alive(w).filter((c) => c.houseId === h.id);
const dependentsOf = (w, a) => alive(w).filter((c) => !isAdult(c) && c.guardianId === a.id);
const WANTED = ['goods', 'services']; // things people buy now and then (food is daily)

let W = null; // the world being ticked, so summaries can describe a citizen's situation
const summary = (c) => {
  const biz = c.job && c.job.type === 'biz' ? bizById(W, c.job.id) : null;
  const partner = c.partnerId != null ? byId(W, c.partnerId) : null;
  return {
    id: c.id, name: c.name, age: Math.floor(ageYears(c)), traits: c.traits, cash: Math.round(c.cash),
    job: !c.job ? 'unemployed' : c.job.type === 'gov' ? `town ${c.job.role}` : `${c.job.role} at ${biz ? biz.name : 'a business'}`,
    wage: Math.round(c.wage * 10) / 10,
    partner: partner && partner.alive ? partner.name : null,
    children: dependentsOf(W, c).length,
    owns: W.businesses.filter((b) => b.ownerId === c.id).map((b) => b.name),
  };
};

// ---- helpers ---------------------------------------------------------------

// every move of money is a transfer, so the total never changes
function addCash(from, to, amount) {
  from.cash -= amount;
  to.cash += amount;
}

// The wage floor: the starting wage, or whatever the basket of basics costs if prices have risen.
function livingWage(w) {
  const prices = {};
  for (const p of CFG.products) prices[p] = w.market[p].price;
  // set against the starting tax rate; a later tax rise really does cut take-home pay
  const basket = livingWageAt(prices, CFG.startTax.sales, CFG.startTax.income, w.rent);
  return Math.max(w.lw0, basket);
}

function fire(c, emit, why) {
  if (!c.job) return;
  emit('left_job', c.id, `${c.name} ${why}.`);
  c.job = null;
  c.wage = 0;
}

function payStaff(w, payer, staff, today) {
  const bill = staff.reduce((a, c) => a + c.wage, 0);
  if (bill <= 0) return { bill: 0, ratio: 1 };
  const pay = Math.min(bill, Math.max(0, payer.cash));
  const ratio = pay / bill;
  for (const c of staff) {
    const gross = c.wage * ratio;
    const tax = gross * w.gov.incomeTax;
    c.cash += gross - tax;
    w.gov.cash += tax;
    today.incomeTax += tax;
  }
  payer.cash -= pay;
  return { bill, ratio };
}

function buyFrom(w, biz, qtyWanted, buyer, today) {
  const price = w.market[biz.product].price;
  const unit = price * (1 + w.gov.salesTax);
  const q = Math.max(0, Math.min(qtyWanted, biz.inventory, buyer.cash / unit));
  if (q <= 0) return 0;
  const cost = q * price;
  const tax = cost * w.gov.salesTax;
  buyer.cash -= cost + tax;
  biz.cash += cost;
  w.gov.cash += tax;
  biz.inventory -= q;
  today.sales += cost;
  today.salesTax += tax;
  return q;
}

function foodAssistance(w, shortfall, buyer, today) {
  const price = w.market.food.price;
  let got = 0;
  const sellers = w.businesses.filter((b) => b.product === 'food' && b.inventory > 0)
    .sort((a, b) => b.inventory - a.inventory);
  for (const s of sellers) {
    const q = Math.min(shortfall - got, s.inventory, Math.max(0, w.gov.cash) / price);
    if (q <= 0) continue;
    addCash(w.gov, s, q * price);
    s.inventory -= q;
    today.benefits += q * price;
    today.sales += q * price;
    got += q;
  }
  void buyer;
  return got;
}

function buyProduct(w, product, qty, buyer, today) {
  let got = 0;
  const sellers = w.businesses.filter((b) => b.product === product && b.inventory > 0)
    .sort((a, b) => b.inventory - a.inventory);
  for (const s of sellers) {
    if (got >= qty - 1e-9) break;
    got += buyFrom(w, s, qty - got, buyer, today);
  }
  return got;
}

// ---- the daily tick --------------------------------------------------------

export async function tick(w, rng, resolve, emit) {
  W = w;
  w.day += 1;
  const day = w.day;
  const today = (w.today = {
    sales: 0, incomeTax: 0, salesTax: 0, rent: 0, govWages: 0, benefits: 0,
    houseBuild: 0, publicWorks: 0, births: 0, deaths: 0,
  });
  for (const c of alive(w)) c.age += 1;

  // 1. production
  for (const b of w.businesses) b.inventory += staffOf(w, b).length * b.outputPerWorker;
  const dem = { food: 0, goods: 0, services: 0 };
  const got = { food: 0, goods: 0, services: 0 };
  for (const p of CFG.products) {
    w.market[p].supplyPre = w.businesses.filter((b) => b.product === p).reduce((a, b) => a + b.inventory, 0);
  }

  // 2. wages (businesses first, then the government)
  for (const b of w.businesses) {
    const { bill, ratio } = payStaff(w, b, staffOf(w, b), today);
    b.distress = bill > 0 && ratio < 1 ? b.distress + 1 : 0;
  }
  today.govWages = (() => {
    const { bill, ratio } = payStaff(w, w.gov, govStaff(w), today);
    return bill * ratio;
  })();

  w.infrastructure += govStaff(w).filter((c) => c.job.role === 'builder').length;

  // 3. unemployment benefit, enough to eat on
  const foodUnit = w.market.food.price * (1 + w.gov.salesTax);
  for (const c of adultsOf(w)) {
    if (c.job || c.cash >= CFG.benefitCashLimitDays * w.lw0) continue;
    const amount = Math.max(CFG.benefitFloorFrac * w.lw0, 1.5 * foodUnit * (1 + dependentsOf(w, c).length));
    if (w.gov.cash < amount) continue;
    addCash(w.gov, c, amount);
    today.benefits += amount;
  }

  // 4. food (children are fed by their guardian)
  for (const a of rng.shuffle(adultsOf(w))) {
    const kids = dependentsOf(w, a);
    const need = (1 + kids.length) * CFG.foodPerDay;
    dem.food += need;
    let q = buyProduct(w, 'food', need, a, today);
    // food assistance: if the household cannot afford its food but food exists, the town covers the rest
    if (q < need - 1e-9) q += foodAssistance(w, need - q, a, today);
    got.food += q;
    const fed = q >= need - 1e-9;
    for (const p of [a, ...kids]) p.hunger = fed ? 0 : p.hunger + 1;
  }

  // 5. rent
  for (const h of w.houses) {
    const adults = occupants(w, h).filter(isAdult);
    if (!adults.length) continue;
    const share = w.rent / adults.length;
    for (const a of adults) {
      const pay = Math.min(a.cash, share);
      addCash(a, w.gov, pay);
      today.rent += pay;
    }
  }

  // 6. goods and services: wanted every so often
  for (const a of rng.shuffle(adultsOf(w))) {
    for (const p of WANTED) {
      // people buy less of these when the price is high and more when it is low
      const response = clamp(w.basePrice[p] / w.market[p].price, 0.5, 1.2);
      a.wants[p] = Math.min(3, a.wants[p] + needPerDay(p) * response);
      if (a.wants[p] >= 1) {
        dem[p] += 1;
        const q = buyProduct(w, p, 1, a, today);
        got[p] += q;
        if (q >= 1 - 1e-9) a.wants[p] -= 1;
      }
    }
  }

  // 6a. people with savings spend a share of them on services (keeps money moving)
  for (const a of rng.shuffle(adultsOf(w))) {
    const above = CFG.spendAboveDays * w.lw0;
    if (a.cash <= above) continue;
    const budget = (a.cash - above) * CFG.spendShare;
    const want = budget / (w.market.services.price * (1 + w.gov.salesTax));
    dem.services += want;
    got.services += buyProduct(w, 'services', want, a, today);
  }

  // 6b. public works: the town spends what it holds above a reserve on goods (roads, halls)
  {
    const reserve = CFG.reserveDays * w.gov.outlayAvg;
    if (w.gov.cash > reserve) {
      let budget = (w.gov.cash - reserve) * CFG.publicWorksShare;
      const sellers = w.businesses.filter((b) => b.product === 'goods' && b.inventory > 0)
        .sort((a, b) => b.inventory - a.inventory);
      for (const s of sellers) {
        if (budget <= 0) break;
        const price = w.market.goods.price;
        const units = Math.min(budget / price, s.inventory);
        const cost = units * price;
        addCash(w.gov, s, cost);
        s.inventory -= units;
        w.infrastructure += units;
        today.publicWorks += cost;
        dem.goods += units;
        got.goods += units;
        budget -= cost;
      }
    }
  }

  // 7. prices: judged on the supply there was before the day's sales
  for (const p of CFG.products) {
    const mk = w.market[p];
    const stock = w.businesses.filter((b) => b.product === p).reduce((a, b) => a + b.inventory, 0);
    const stockedOut = stock < 0.05 && dem[p] - got[p] > 1e-6;
    // real demand = what was bought, plus what people tried to buy only if the shelves ran empty
    // (wants from people who are simply broke do not count)
    const effective = got[p] + (stockedOut ? dem[p] - got[p] : 0);
    mk.avgDemand = 0.9 * mk.avgDemand + 0.1 * Math.max(effective, 0.5);
    mk.ratio = mk.supplyPre / Math.max(1, mk.avgDemand);
    if (stockedOut || mk.ratio < 1.0) mk.price *= 1.03;
    else if (mk.ratio > (CFG.spoilage[p] >= 1 ? 1.6 : 2.5)) mk.price *= 0.97;
    mk.price = clamp(mk.price, w.basePrice[p] * CFG.priceBand[0], w.basePrice[p] * CFG.priceBand[1]);
  }
  for (const b of w.businesses) b.inventory *= 1 - CFG.spoilage[b.product];

  // 7b. the town pays the living wage, and hires or lays off its public works crew
  if (day % CFG.wageReviewDays === 0) {
    const reserveDays = w.gov.cash / Math.max(1, w.gov.outlayAvg);
    const crew = govStaff(w).filter((c) => c.job.role === 'builder');
    const jobless = adultsOf(w).filter((c) => !c.job);
    const privateVacancies = w.businesses.some((b) => b.target > staffOf(w, b).length);
    if (!privateVacancies && reserveDays > CFG.crewHireReserveDays && jobless.length
      && crew.length < adultsOf(w).length * CFG.crewShareOfAdults) {
      const c = rng.pick(jobless);
      c.job = { type: 'gov', role: 'builder' };
      emit('hired', c.id, `${c.name} joined the town's public works crew.`);
    } else if (reserveDays < CFG.crewFireReserveDays && crew.length) {
      fire(crew[crew.length - 1], emit, "was laid off from the town's public works crew (treasury low)");
    }
    w.gov.baseWage = livingWage(w);
    for (const c of govStaff(w)) c.wage = c.job.role === 'president' ? 2 * w.gov.baseWage : w.gov.baseWage;
  }

  // 8. business management
  for (const b of w.businesses) {
    const staff = staffOf(w, b);
    const bill = staff.reduce((a, c) => a + c.wage, 0);
    if ((day + b.id) % CFG.wageReviewDays === 0) {
      // staffing: size the workforce to what the market actually buys
      const sellers = w.businesses.filter((x) => x.product === b.product).length;
      // a stockpile bigger than a few days of sales is worked down by hiring fewer people
      const dmd = w.market[b.product].avgDemand;
      const excess = Math.max(0, b.inventory - 3 * dmd) / CFG.stockRunDownDays;
      const hot = w.market[b.product].price > w.basePrice[b.product] * CFG.hotPrice ? 1 : 0;
      const desired = clamp(
        Math.ceil(Math.max(0, dmd * CFG.staffMargin - excess) / b.outputPerWorker / sellers) + hot, 1, b.maxStaff,
      );
      b.target = desired;
      if (staff.length > desired) {
        const out = staff.filter((c) => c.job.role === 'worker').pop();
        if (out) {
          b.target = Math.max(desired, staff.length - 1);
          fire(out, emit, `was let go by ${b.name} (less demand than workers)`);
        }
      }
      // wage = living wage plus a premium that grows while jobs go unfilled and shrinks while people are jobless
      const jobless = adultsOf(w).filter((x) => !x.job).length;
      if (b.target > staff.length) b.premium = Math.min(CFG.maxWagePremium, b.premium + 0.02);
      else if (jobless > 0) b.premium = Math.max(0, b.premium - 0.02);
      b.wage = livingWage(w) * (1 + b.premium);
      for (const c of staff) c.wage = b.wage;
      // dividend to the owner from what is left above a cash buffer
      const owner = byId(w, b.ownerId);
      if (owner && owner.alive && bill > 0) {
        const keep = bill * CFG.dividendBufferDays;
        if (b.cash > keep) addCash(b, owner, (b.cash - keep) * CFG.dividendShare);
      }
    }
    if (b.distress >= 10 && staff.length > 2) {
      const out = staff.filter((c) => c.job && c.job.role === 'worker').pop();
      if (out) {
        b.target = Math.max(2, staff.length - 1);
        b.distress = 0;
        fire(out, emit, `was let go by ${b.name} (cannot afford wages)`);
      }
    }
  }

  // 8b. founding new businesses
  if (day % 10 === 0) await foundBusinesses(w, rng, resolve, emit);

  // 9. job hunting
  const clerkTarget = Math.max(1, Math.round(adultsOf(w).length * CFG.govShareOfAdults));
  for (const c of rng.shuffle(adultsOf(w).filter((x) => !x.job))) {
    if (!rng.chance(0.35)) continue;
    const options = [];
    for (const b of w.businesses) {
      if (b.target > staffOf(w, b).length) options.push({ id: `biz:${b.id}`, label: b.name, wage: b.wage });
    }
    const clerks = govStaff(w).filter((x) => x.job.role === 'clerk').length;
    if (clerks < clerkTarget && w.gov.cash > 100) {
      options.push({ id: 'gov:clerk', label: 'Town hall clerk', wage: w.gov.baseWage });
    }
    if (!options.length) continue;
    const ans = await resolve('job_choice', { citizen: summary(c), options });
    emit('decision', c.id, `${c.name} chose a job: ${ans.choice} (${ans.reason})`, { kind: 'job_choice', ans });
    const pick = options.find((o) => o.id === ans.choice);
    if (!pick) continue;
    if (pick.id === 'gov:clerk') {
      c.job = { type: 'gov', role: 'clerk' };
      c.wage = w.gov.baseWage;
    } else {
      const b = bizById(w, Number(pick.id.split(':')[1]));
      c.job = { type: 'biz', id: b.id, role: 'worker' };
      c.wage = b.wage;
    }
    emit('hired', c.id, `${c.name} started work at ${pick.label}.`);
  }

  // 9b. workers move to better-paying openings, or out of a firm that has more staff than it needs
  for (const c of rng.shuffle(adultsOf(w).filter((x) => x.job && x.job.type === 'biz' && x.job.role === 'worker'))) {
    if (!rng.chance(0.05)) continue;
    const here = bizById(w, c.job.id);
    const over = staffOf(w, here).length > here.target;
    // nobody leaves a food producer that has no spare hands
    if (here.product === 'food' && !over) continue;
    const open = w.businesses.filter((b) => b.id !== here.id && b.target > staffOf(w, b).length)
      .sort((a, b) => b.wage - a.wage)[0];
    if (open && (over || open.wage > c.wage * 1.03)) {
      emit('moved_job', c.id, `${c.name} moved from ${here.name} to ${open.name}.`);
      c.job = { type: 'biz', id: open.id, role: 'worker' };
      c.wage = open.wage;
    }
  }

  // 10. life: pairing, children, births, deaths
  lifeEvents(w, rng, emit, today, day);

  // 11. housing
  housing(w, emit, today);

  // 12. politics
  await politics(w, rng, resolve, emit, day);

  // gov outlay average (for tax decisions)
  w.gov.outlayAvg = 0.95 * w.gov.outlayAvg + 0.05 * (today.govWages + today.benefits);
  w.gov.revenueAvg = 0.95 * w.gov.revenueAvg + 0.05 * (today.incomeTax + today.salesTax + today.rent);
  w.gov.spendAvg = w.gov.outlayAvg;

  // invariant: money is only moved, never created or destroyed
  const total = totalMoney(w);
  if (!Number.isFinite(total) || Math.abs(total - w.startMoney) > 1e-6 * w.startMoney + 1e-6) {
    throw new Error(`Money not conserved on day ${day}: ${total} vs ${w.startMoney}`);
  }
}

// ---- founding businesses ----------------------------------------------------

async function foundBusinesses(w, rng, resolve, emit) {
  const owned = (c) => w.businesses.filter((b) => b.ownerId === c.id).length;
  for (const c of rng.shuffle(adultsOf(w))) {
    if (owned(c) >= CFG.maxBusinessesPerOwner || (c.job && c.job.type === 'gov') || c.cash < CFG.founderCashDays * w.lw0 || c.traits.ambition < 0.5) continue;
    const options = Object.entries(CFG.types).map(([type, t]) => ({
      id: type, label: `new ${t.label.toLowerCase()}`,
      margin: w.market[t.product].price * t.outputPerWorker - w.gov.baseWage,
    })).filter((o) => o.margin > 1).sort((a, b) => b.margin - a.margin);
    if (!options.length) continue;
    const ans = await resolve('found_business', { citizen: summary(c), options });
    emit('decision', c.id, `${c.name} on starting a business: ${ans.choice} (${ans.reason})`, { kind: 'found_business', ans });
    const pick = options.find((o) => o.id === ans.choice);
    if (!pick) continue;
    const t = CFG.types[pick.id];
    const biz = {
      id: newId(w), type: pick.id, name: `${c.name}'s ${t.label}`, product: t.product, ownerId: c.id,
      cash: 0, wage: w.gov.baseWage, premium: 0, target: 3, maxStaff: t.maxStaff,
      outputPerWorker: t.outputPerWorker, inventory: 0, distress: 0, soldToday: 0,
      x: 3 + ((w.businesses.length - 3) % 5) * 7, y: 1 + 12 * Math.floor(((w.businesses.length - 3) % 10) / 5),
    };
    addCash(c, biz, CFG.founderCapitalDays * w.lw0);
    if (c.job && c.job.role !== 'owner') fire(c, emit, 'left their job to run their own business');
    c.job = { type: 'biz', id: biz.id, role: 'owner' };
    c.wage = biz.wage;
    w.businesses.push(biz);
    emit('business_founded', c.id, `${c.name} founded ${biz.name}.`, { bizId: biz.id });
    break; // at most one new business per check
  }
}

// ---- life ------------------------------------------------------------------

function lifeEvents(w, rng, emit, today, day) {
  // coming of age
  for (const c of alive(w)) {
    if (c.guardianId != null && isAdult(c)) {
      const g = byId(w, c.guardianId);
      c.guardianId = null;
      emit('came_of_age', c.id, `${c.name} turned ${CFG.adultAgeYears} and is now an adult.`);
      if (g && g.alive && g.cash > 100) addCash(g, c, 30);
    }
  }

  // births
  for (const f of alive(w)) {
    if (f.pregnantUntil != null && day >= f.pregnantUntil) {
      f.pregnantUntil = null;
      const father = f.partnerId != null ? byId(w, f.partnerId) : null;
      const baby = {
        id: newId(w), name: '', sex: rng.chance(0.5) ? 'F' : 'M', age: 0, alive: true, cash: 0,
        job: null, wage: 0, houseId: f.houseId, partnerId: null,
        parents: father ? [f.id, father.id] : [f.id], guardianId: f.id, hunger: 0,
        wants: { goods: 0, services: 0 }, pregnantUntil: null, nextChildCheck: 0,
        traits: blendTraits(rng, f.traits, (father && father.traits) || f.traits), bornDay: day,
      };
      baby.name = pickName(w, rng);
      w.citizens.push(baby);
      today.births += 1;
      emit('birth', f.id, `${f.name} had a baby, ${baby.name}.`, { babyId: baby.id });
    }
  }

  // pairing
  const singles = rng.shuffle(adultsOf(w).filter((c) => c.partnerId == null && ageYears(c) < 45));
  for (const a of singles) {
    if (a.partnerId != null || !rng.chance(CFG.pairChancePerDay * 5)) continue;
    const pool = singles.filter(
      (b) => b.id !== a.id && b.partnerId == null && b.sex !== a.sex && Math.abs(ageYears(a) - ageYears(b)) <= 12,
    );
    if (!pool.length) continue;
    const b = rng.pick(pool);
    a.partnerId = b.id;
    b.partnerId = a.id;
    emit('partnered', a.id, `${a.name} and ${b.name} became a couple and moved in together.`);
    b.houseId = a.houseId ?? b.houseId;
  }

  // couples who might want a child (asked in the politics step, where async work is done)
  for (const f of adultsOf(w)) {
    if (f.sex !== 'F' || f.partnerId == null || f.pregnantUntil != null) continue;
    if (ageYears(f) < 18 || ageYears(f) > 40 || day < f.nextChildCheck) continue;
    const p = byId(w, f.partnerId);
    if (!p || !p.alive) continue;
    if (!rng.chance(CFG.childChancePerDay * 4)) continue;
    f.nextChildCheck = day + 60;
    w.pendingChild = w.pendingChild || [];
    w.pendingChild.push([f.id, p.id]);
  }

  // deaths
  for (const c of alive(w)) {
    const y = ageYears(c);
    let cause = null;
    if (c.hunger >= CFG.starveAfterDays) cause = 'starved';
    else if (y >= CFG.deathAgeYears && rng.chance(0.00015 * Math.exp((y - CFG.deathAgeYears) / 7.5))) cause = 'old age';
    if (cause) bury(w, c, cause, emit, today);
  }
}

function bury(w, c, cause, emit, today) {
  c.alive = false;
  today.deaths += 1;
  emit('death', c.id, `${c.name} died (${cause}) at ${Math.floor(ageYears(c))}.`, { cause });
  // estate: partner, else adult children, else the treasury
  const partner = c.partnerId != null ? byId(w, c.partnerId) : null;
  const heirs = partner && partner.alive
    ? [partner]
    : alive(w).filter((x) => isAdult(x) && x.parents.includes(c.id));
  if (c.cash > 0) {
    if (heirs.length) for (const h of heirs) addCash(c, h, c.cash / heirs.length);
    else addCash(c, w.gov, c.cash);
  }
  c.cash = 0;
  if (partner) partner.partnerId = null;
  c.partnerId = null;
  for (const b of w.businesses.filter((x) => x.ownerId === c.id)) {
    const heir = heirs.find((h) => h.alive);
    b.ownerId = heir ? heir.id : null;
    if (heir) emit('inherited', heir.id, `${heir.name} inherited ${b.name}.`);
  }
  if (c.job && c.job.role === 'president') w.gov.presidentId = null;
  c.job = null;
  c.wage = 0;
  c.houseId = null;
  // orphans get a guardian
  for (const kid of alive(w).filter((x) => !isAdult(x) && x.guardianId === c.id)) {
    const other = kid.parents.map((id) => byId(w, id)).find((p) => p && p.alive && isAdult(p));
    const g = other || w.citizens.find((x) => x.alive && isAdult(x) && x.id !== c.id);
    kid.guardianId = g ? g.id : null;
    if (g) kid.houseId = g.houseId;
  }
}

// ---- housing ---------------------------------------------------------------

function housing(w, emit, today) {
  let builtToday = false;
  for (const c of adultsOf(w)) {
    if (c.houseId != null) continue;
    const free = w.houses.find((h) => occupants(w, h).length < CFG.houseCapacity);
    if (free) { c.houseId = free.id; continue; }
    const shop = w.businesses.find((b) => b.product === 'goods');
    const cost = CFG.houseBuildGoods * w.market.goods.price;
    if (shop && w.gov.cash > cost + 50 && !builtToday) {
      addCash(w.gov, shop, cost);
      today.houseBuild += cost;
      c.houseId = addHouse(w).id;
      emit('house_built', c.id, `The town built a new house for ${c.name}.`);
      builtToday = true;
    }
  }
}

// ---- politics --------------------------------------------------------------

async function politics(w, rng, resolve, emit, day) {
  for (const [fid, pid] of w.pendingChild || []) {
    const f = byId(w, fid);
    const p = byId(w, pid);
    if (!f || !p || !f.alive || !p.alive) continue;
    const ans = await resolve('have_child', {
      citizen: summary(f), partner: summary(p),
      householdCash: f.cash + p.cash, hasIncome: !!(f.job || p.job),
    });
    emit('decision', f.id, `${f.name} and ${p.name} on having a child: ${ans.choice} (${ans.reason})`, { kind: 'have_child', ans });
    if (ans.choice === 'yes') {
      f.pregnantUntil = day + CFG.pregnancyDays;
      emit('expecting', f.id, `${f.name} is expecting a baby.`);
    }
  }
  w.pendingChild = [];

  if (w.gov.presidentId == null || day % CFG.electionEveryDays === 0) await election(w, rng, resolve, emit);

  if (day % CFG.taxReviewDays === 0 && w.gov.presidentId != null) {
    const pres = byId(w, w.gov.presidentId);
    const ans = await resolve('set_taxes', {
      president: summary(pres), treasury: w.gov.cash, dailyOutlay: w.gov.outlayAvg,
      dailyRevenue: w.gov.revenueAvg, incomeTax: w.gov.incomeTax, salesTax: w.gov.salesTax,
      unemployment: adultsOf(w).length ? adultsOf(w).filter((x) => !x.job).length / adultsOf(w).length : 0,
      hungry: alive(w).filter((x) => x.hunger > 0).length,
      avgCashDays: adultsOf(w).length ? adultsOf(w).reduce((a, x) => a + x.cash, 0) / adultsOf(w).length / w.lw0 : 0,
    });
    const g = w.gov;
    const b = CFG.taxBounds;
    const step = 0.02;
    if (ans.choice === 'raise_income') g.incomeTax = clamp(g.incomeTax + step, b.income[0], b.income[1]);
    if (ans.choice === 'lower_income') g.incomeTax = clamp(g.incomeTax - step, b.income[0], b.income[1]);
    if (ans.choice === 'raise_sales') g.salesTax = clamp(g.salesTax + step, b.sales[0], b.sales[1]);
    if (ans.choice === 'lower_sales') g.salesTax = clamp(g.salesTax - step, b.sales[0], b.sales[1]);
    if (ans.choice !== 'hold') {
      emit('taxes', pres.id, `President ${pres.name} changed taxes (${ans.choice}): income ${(g.incomeTax * 100).toFixed(0)}%, sales ${(g.salesTax * 100).toFixed(0)}%. ${ans.reason}`, { ans });
    }
  }
}

async function election(w, rng, resolve, emit) {
  const adults = adultsOf(w);
  if (!adults.length) return;
  let cands = adults.filter((c) => c.traits.ambition >= 0.5);
  if (cands.length < 2) cands = adults.slice(0, Math.max(1, Math.min(3, adults.length)));
  const options = cands.map((c) => ({ id: c.id, label: c.name, traits: c.traits }));
  const tally = new Map(cands.map((c) => [c.id, 0]));
  for (const v of adults) {
    const ans = await resolve('vote', { voter: summary(v), options, incumbentId: w.gov.presidentId });
    if (tally.has(ans.choice)) tally.set(ans.choice, tally.get(ans.choice) + 1);
  }
  let winnerId = null;
  let top = -1;
  for (const [id, n] of rng.shuffle([...tally.entries()])) if (n > top) { top = n; winnerId = id; }
  const winner = byId(w, winnerId);
  const old = w.gov.presidentId != null ? byId(w, w.gov.presidentId) : null;
  if (old && old.alive && old.id !== winner.id) {
    old.job = null;
    old.wage = 0;
  }
  winner.job = { type: 'gov', role: 'president' };
  winner.wage = w.gov.baseWage * 2;
  w.gov.presidentId = winner.id;
  emit('election', winner.id, `${winner.name} won the election with ${top} of ${adults.length} votes.`, { tally: [...tally.entries()] });
}
