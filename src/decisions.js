import { CFG } from './config.js';

// Every key moment goes through one function: resolve(kind, ctx) -> { choice, reason }.
// This file is the plain-code fallback. The AI layer wraps it and only replaces it when
// it has budget; if it cannot answer, this answer is used, so the colony never stalls.
export function makeDefaultResolver(rng) {
  return async function resolve(kind, ctx) {
    switch (kind) {
      case 'job_choice': {
        const best = [...ctx.options].sort((a, b) => b.wage - a.wage)[0];
        return best
          ? { choice: best.id, reason: 'took the best paying opening' }
          : { choice: 'none', reason: 'nothing available' };
      }
      case 'vote': {
        let best = null;
        let bestScore = -1;
        for (const cand of ctx.options) {
          const t = cand.traits;
          const v = ctx.voter.traits;
          const closeness = 1 - (Math.abs(t.thrift - v.thrift) + Math.abs(t.kindness - v.kindness)) / 2;
          const score = closeness + (cand.id === ctx.incumbentId ? 0.2 : 0) + rng.next() * 0.5;
          if (score > bestScore) { bestScore = score; best = cand; }
        }
        return { choice: best.id, reason: 'voted for the candidate closest to their own values' };
      }
      case 'set_taxes': {
        const reserveDays = ctx.treasury / Math.max(1, ctx.dailyOutlay);
        const net = ctx.dailyRevenue - ctx.dailyOutlay;
        const struggling = ctx.hungry > 0 || ctx.avgCashDays < 1 || ctx.unemployment > 0.15;
        if (reserveDays < 8 && net < 0) {
          return { choice: ctx.incomeTax <= ctx.salesTax * 2 ? 'raise_income' : 'raise_sales', reason: 'the treasury is running dry and spending exceeds income' };
        }
        if (reserveDays > 25 || (struggling && reserveDays > 12)) {
          return { choice: ctx.incomeTax > ctx.salesTax * 2 ? 'lower_income' : 'lower_sales', reason: struggling ? 'people are struggling and the treasury can afford a cut' : 'the treasury is comfortable' };
        }
        return { choice: 'hold', reason: 'the budget is balanced enough' };
      }
      case 'have_child': {
        const ok = ctx.householdCash >= 120 && ctx.hasIncome;
        return { choice: ok ? 'yes' : 'no', reason: ok ? 'secure enough to start a family' : 'not secure enough yet' };
      }
      case 'found_business': {
        const best = ctx.options[0];
        const go = rng.next() < 0.3 + 0.6 * ctx.citizen.traits.risk;
        return go && best
          ? { choice: best.id, reason: `saw good margins in a ${best.id}` }
          : { choice: 'none', reason: 'prefers to keep their savings' };
      }
      default:
        return { choice: 'none', reason: 'no rule' };
    }
  };
}

export const DECISION_KINDS = ['job_choice', 'vote', 'set_taxes', 'have_child', 'found_business'];
export const _cfg = CFG;
