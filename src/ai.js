import cp from 'node:child_process';
import os from 'node:os';
import { describeTraits } from './world.js';
import { getMeta, logDecision, memoryOf, setMeta } from './db.js';

// The AI layer. It answers the same resolve(kind, ctx) questions as the plain-code rules, by asking
// Claude (on the subscription login, never an API key) to play the citizen. Anything that goes wrong
// (cap reached, usage high, timeout, bad answer) quietly falls back to the plain-code rule, so the
// colony never stalls and never spends more than its budget.

// Where `claude` finds its login. Defaults to the current user's home; AGENT_HOME overrides it.
const HOME_DIR = process.env.AGENT_HOME || os.homedir();
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';

export const AI_DEFAULTS = {
  model: process.env.COLONY_AI_MODEL || 'claude-haiku-5-5', // small and cheap on purpose
  kinds: ['vote', 'set_taxes', 'have_child', 'found_business'], // job_choice stays plain code (too frequent)
  dailyCap: Number(process.env.COLONY_AI_DAILY_CAP || 60), // calls per real day
  perTickCap: Number(process.env.COLONY_AI_TICK_CAP || 30), // calls per colony day
  pauseFiveHour: Number(process.env.COLONY_AI_PAUSE_5H || 0.7), // stop asking above this share of the 5-hour limit
  pauseSevenDay: Number(process.env.COLONY_AI_PAUSE_7D || 0.8),
  timeoutMs: 90000,
};

const SYSTEM = `You are playing one citizen of a small private colony simulation, deciding what that person would do.
Answer as the person, using only the facts given. Think about their personality, money, family and memories.
Reply with ONLY one JSON object and nothing else: {"choice": "<one of the allowed ids>", "reason": "<one short sentence in the first person>"}`;

function cleanEnv() {
  const e = { ...process.env, HOME: HOME_DIR };
  delete e.ANTHROPIC_API_KEY; // always the subscription login
  delete e.ANTHROPIC_AUTH_TOKEN;
  return e;
}

function parseUsage(info) {
  const w = info && info.unifiedWindows;
  if (!w) return null;
  const out = {};
  for (const name of ['five_hour', 'seven_day']) {
    if (w[name] && typeof w[name].utilization === 'number') out[name] = { u: w[name].utilization, resetsAt: w[name].resetsAt };
  }
  return Object.keys(out).length ? out : null;
}

// Runs one claude -p call. Resolves { text, usage, tokens } or rejects.
export function askClaude(prompt, { model, timeoutMs, system = SYSTEM }) {
  return new Promise((resolve, reject) => {
    const args = ['-p', prompt, '--tools', '', '--disable-slash-commands', '--strict-mcp-config', '--setting-sources', '',
      '--system-prompt', system, '--output-format', 'stream-json', '--verbose', '--max-turns', '1',
      '--no-session-persistence', '--model', model];
    const child = cp.spawn(CLAUDE_BIN, args, { cwd: HOME_DIR, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    let err = '';
    let text = null;
    let usage = null;
    let tokens = null;
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('timed out')); }, timeoutMs);
    const onLine = (line) => {
      if (!line.startsWith('{')) return;
      let e;
      try { e = JSON.parse(line); } catch { return; }
      if (e.type === 'rate_limit_event') usage = parseUsage(e.rate_limit_info) || usage;
      if (e.type === 'result') {
        text = typeof e.result === 'string' ? e.result : null;
        if (e.usage) tokens = { in: (e.usage.input_tokens || 0) + (e.usage.cache_read_input_tokens || 0) + (e.usage.cache_creation_input_tokens || 0), out: e.usage.output_tokens || 0 };
        if (e.is_error) err = String(e.result || 'error');
      }
    };
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d) => { err += d.toString('utf8').slice(0, 400); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', () => {
      clearTimeout(timer);
      if (buf.trim()) onLine(buf.trim());
      if (text == null) reject(new Error(err || 'no answer'));
      else resolve({ text, usage, tokens });
    });
  });
}

function pickJson(text) {
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

const money = (x) => `${Math.round(x)}`;

function who(c) {
  const bits = [`You are ${c.name}, age ${c.age}. Personality: ${describeTraits(c.traits)}.`];
  bits.push(`Work: ${c.job}${c.wage ? ` (earning ${c.wage} a day)` : ''}. Savings: ${money(c.cash)}.`);
  if (c.partner) bits.push(`Partner: ${c.partner}.`);
  if (c.children) bits.push(`Children at home: ${c.children}.`);
  if (c.owns && c.owns.length) bits.push(`You own: ${c.owns.join(', ')}.`);
  return bits.join(' ');
}

function memoryText(rows) {
  if (!rows.length) return 'You have no notable memories yet.';
  return 'Things you remember:\n' + rows.map((r) => `- Day ${r.day}: ${r.text}`).join('\n');
}

// Returns { allowed: [ids], text } for a decision, or null if this kind is not asked of the AI.
export function buildPrompt(kind, ctx, memory) {
  if (kind === 'vote') {
    const allowed = ctx.options.map((o) => String(o.id));
    const list = ctx.options.map((o) => `  id ${o.id}: ${o.label}, ${describeTraits(o.traits)}${o.id === ctx.incumbentId ? ' (current president)' : ''}`).join('\n');
    return { allowed, text: `${who(ctx.voter)}\n${memoryText(memory)}\n\nIt is the yearly election for president of the colony. Candidates:\n${list}\n\nWho do you vote for?` };
  }
  if (kind === 'set_taxes') {
    const allowed = ['raise_income', 'lower_income', 'raise_sales', 'lower_sales', 'hold'];
    return {
      allowed,
      text: `${who(ctx.president)}\n${memoryText(memory)}\n\nYou are the president and it is time to review taxes. The town treasury holds ${money(ctx.treasury)} and spends about ${money(ctx.dailyOutlay)} a day on wages and benefits while taking in about ${money(ctx.dailyRevenue)} a day. Income tax is ${(ctx.incomeTax * 100).toFixed(0)}% and sales tax is ${(ctx.salesTax * 100).toFixed(0)}%. ${(ctx.unemployment * 100).toFixed(0)}% of adults are out of work, ${ctx.hungry} people went hungry recently, and the average adult holds about ${ctx.avgCashDays.toFixed(1)} days of living costs in savings. Taxes change by 2 points at a time.\n\nAllowed answers: raise_income, lower_income, raise_sales, lower_sales, hold. What do you do?`,
    };
  }
  if (kind === 'have_child') {
    return {
      allowed: ['yes', 'no'],
      text: `${who(ctx.citizen)}\n${memoryText(memory)}\n\nYou and your partner ${ctx.partner.name} (savings ${money(ctx.partner.cash)}) have a chance to start a baby. Together you hold ${money(ctx.householdCash)} and ${ctx.hasIncome ? 'at least one of you has a job' : 'neither of you has a job'}. A child needs food every day and cannot work for 16 years.\n\nAllowed answers: yes, no. Do you want a baby now?`,
    };
  }
  if (kind === 'found_business') {
    const allowed = [...ctx.options.map((o) => o.id), 'none'];
    const list = ctx.options.map((o) => `  ${o.id}: ${o.label} (profit per worker per day about ${money(o.margin)} after wages)`).join('\n');
    return {
      allowed,
      text: `${who(ctx.citizen)}\n${memoryText(memory)}\n\nYou have enough savings to start a business of your own, which costs about ten days of wages to get going and means you run it yourself. Options:\n${list}\n  none: keep your savings and your current work\n\nAllowed answers: ${allowed.join(', ')}. What do you do?`,
    };
  }
  return null;
}

const chicagoDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

export function makeAiResolver({ db, fallback, config = {}, getDay = () => 0 }) {
  const cfg = { ...AI_DEFAULTS, ...config };
  let tickCalls = 0;
  let tickDay = -1;
  const state = () => getMeta(db, 'ai', { date: chicagoDate(), calls: 0, usage: null, lastError: null, total: { calls: 0, ai: 0, fell: 0, in: 0, out: 0 } });

  function gate() {
    const s = state();
    if (s.date !== chicagoDate()) { s.date = chicagoDate(); s.calls = 0; setMeta(db, 'ai', s); }
    if (s.calls >= cfg.dailyCap) return `daily cap of ${cfg.dailyCap} calls reached`;
    const now = Date.now() / 1000;
    const u = s.usage;
    if (u && u.five_hour && u.five_hour.u >= cfg.pauseFiveHour && (!u.five_hour.resetsAt || u.five_hour.resetsAt > now)) {
      return `Claude 5-hour usage is at ${(u.five_hour.u * 100).toFixed(0)}%`;
    }
    if (u && u.seven_day && u.seven_day.u >= cfg.pauseSevenDay && (!u.seven_day.resetsAt || u.seven_day.resetsAt > now)) {
      return `Claude weekly usage is at ${(u.seven_day.u * 100).toFixed(0)}%`;
    }
    return null;
  }

  async function resolve(kind, ctx) {
    const citizen = ctx.citizen || ctx.voter || ctx.president;
    const day = getDay();
    const plain = async (note) => {
      const ans = await fallback(kind, ctx);
      if (cfg.kinds.includes(kind)) {
        const s = state();
        s.total.fell += 1;
        setMeta(db, 'ai', s);
      }
      if (kind !== 'job_choice') logDecision(db, { day, kind, citizenId: citizen && citizen.id, choice: ans.choice, reason: ans.reason, source: 'rule', note });
      return ans;
    };
    if (!cfg.kinds.includes(kind)) return plain(null);
    if (day !== tickDay) { tickDay = day; tickCalls = 0; }
    const paused = gate();
    if (paused) return plain(paused);
    if (tickCalls >= cfg.perTickCap) return plain('per-day call limit reached');
    const built = buildPrompt(kind, ctx, memoryOf(db, citizen.id));
    if (!built) return plain('no prompt for this kind');

    tickCalls += 1;
    const started = Date.now();
    const s = state();
    s.calls += 1;
    s.total.calls += 1;
    try {
      const r = await askClaude(built.text, { model: cfg.model, timeoutMs: cfg.timeoutMs });
      if (r.usage) s.usage = r.usage;
      if (r.tokens) { s.total.in += r.tokens.in; s.total.out += r.tokens.out; }
      const parsed = pickJson(r.text);
      const choice = parsed && String(parsed.choice);
      if (!choice || !built.allowed.includes(choice)) {
        s.lastError = `unusable answer for ${kind}: ${r.text.slice(0, 120)}`;
        setMeta(db, 'ai', s);
        return plain('AI answer was not usable');
      }
      s.lastError = null;
      s.total.ai += 1;
      setMeta(db, 'ai', s);
      const reason = String(parsed.reason || '').slice(0, 300);
      const numeric = ctx.options && ctx.options.some((o) => typeof o.id === 'number');
      logDecision(db, { day, kind, citizenId: citizen.id, choice, reason, source: 'ai', ms: Date.now() - started });
      return { choice: numeric ? Number(choice) : choice, reason };
    } catch (e) {
      s.lastError = e.message;
      setMeta(db, 'ai', s);
      return plain(`AI call failed: ${e.message}`);
    }
  }

  // Free-form writing (the weekly report), under the same cap and usage pause as decisions.
  // Returns { text, source: 'ai' | null, note } where source is null if the caller should use its own text.
  async function narrate(prompt, system) {
    const paused = gate();
    if (paused) return { text: null, source: null, note: paused };
    const s = state();
    s.calls += 1;
    s.total.calls += 1;
    try {
      const r = await askClaude(prompt, { model: cfg.model, timeoutMs: cfg.timeoutMs, system });
      if (r.usage) s.usage = r.usage;
      if (r.tokens) { s.total.in += r.tokens.in; s.total.out += r.tokens.out; }
      const text = r.text.replace(/\*\*|^#+\s*/gm, '').trim().slice(0, 1500);
      if (text.length < 40) {
        s.lastError = 'report came back too short';
        setMeta(db, 'ai', s);
        return { text: null, source: null, note: 'AI report was too short' };
      }
      s.lastError = null;
      setMeta(db, 'ai', s);
      return { text, source: 'ai', note: null };
    } catch (e) {
      s.lastError = e.message;
      setMeta(db, 'ai', s);
      return { text: null, source: null, note: `AI call failed: ${e.message}` };
    }
  }

  function status() {
    const s = state();
    const paused = gate();
    return {
      model: cfg.model, kinds: cfg.kinds, dailyCap: cfg.dailyCap, callsToday: s.date === chicagoDate() ? s.calls : 0,
      paused, usage: s.usage, lastError: s.lastError, total: s.total,
    };
  }

  return { resolve, narrate, status };
}
