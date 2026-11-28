// All the tunable numbers live here. One colony day = one real hour when running live.
export const CFG = {
  daysPerYear: 365,
  adultAgeYears: 16,
  startAdults: 12,
  startChildren: 4,

  // what people want (units per person per day)
  foodPerDay: 1,
  wants: { goods: { every: 2.5 }, services: { every: 5 } },
  starveAfterDays: 7,

  // products and the businesses that make them (output = units per worker per day)
  products: ['food', 'goods', 'services'],
  spoilage: { food: 0.25, goods: 0, services: 1 }, // share of unsold stock lost each night
  types: {
    farm: { product: 'food', outputPerWorker: 5, maxStaff: 9, label: 'Farm' },
    workshop: { product: 'goods', outputPerWorker: 3, maxStaff: 8, label: 'Workshop' },
    tavern: { product: 'services', outputPerWorker: 2.2, maxStaff: 8, label: 'Tavern' },
  },
  numeraireWage: 12, // the starting daily wage; everything else is measured against it
  markup: 1.2, // starting prices are set so a worker's output is worth this multiple of the wage
  priceBand: [0.85, 2.0], // prices may drift between these multiples of the starting price
  staffMargin: 1.05,
  stockRunDownDays: 14,
  hotPrice: 1.1, // a price this far above its base means people want more than is made: add a hand
  maxWagePremium: 0.5,
  livingWageMargin: 1.05,
  dividendBufferDays: 12,
  dividendShare: 0.5,
  wageReviewDays: 7,
  // money amounts are written in 'living wages' (one adult's daily cost of living), so the whole
  // economy scales together if prices change
  founderCashDays: 15,
  founderCapitalDays: 10,
  maxBusinessesPerOwner: 3,
  spendAboveDays: 3, // people with more cash than this spend a share of the excess on services
  spendShare: 0.15,

  // government
  rentFrac: 0.3, // house rent per day, as a share of the living wage
  houseCapacity: 4,
  houseBuildGoods: 40,
  benefitFloorFrac: 0.35,
  benefitCashLimitDays: 1.5,
  taxBounds: { income: [0.05, 0.25], sales: [0.02, 0.15] },
  startTax: { income: 0.15, sales: 0.08 },
  startTreasuryDays: 30,
  taxReviewDays: 30,
  reserveDays: 20,
  publicWorksShare: 0.1,
  crewShareOfAdults: 0.2, // most of the adults the town will employ on its public works crew
  crewHireReserveDays: 15,
  crewFireReserveDays: 7,
  govShareOfAdults: 0.08,
  electionEveryDays: 365,

  // people
  startCashDays: 6,
  businessCashDays: 15,
  startAdultAgeYears: [20, 50],
  pairChancePerDay: 0.004,
  childChancePerDay: 0.006,
  pregnancyDays: 270,
  deathAgeYears: 60,

  // map (for the future viewer)
  map: { w: 40, h: 24 },
};

export const FIRST_NAMES = [
  'Ada', 'Bram', 'Cora', 'Dax', 'Elin', 'Finn', 'Gwen', 'Hugo', 'Ivy', 'Jory',
  'Kira', 'Leif', 'Mara', 'Nico', 'Orla', 'Pax', 'Quinn', 'Rhea', 'Soren', 'Tess',
  'Uri', 'Vera', 'Wren', 'Xan', 'Yara', 'Zed', 'Alma', 'Boone', 'Cleo', 'Dorian',
  'Edda', 'Felix', 'Greta', 'Hale', 'Isla', 'Jude', 'Kai', 'Lena', 'Milo', 'Nora',
  'Otis', 'Piper', 'Reed', 'Sage', 'Theo', 'Una', 'Vance', 'Willa', 'Yusuf', 'Zora',
];
