// Weekly report: gathers the facts of a stretch of colony days, writes a plain summary of them,
// and builds the prompt the AI uses to turn the same facts into a short written report.

const NOTABLE = ['birth', 'death', 'partnered', 'election', 'taxes', 'business_founded', 'house_built', 'inherited', 'came_of_age', 'expecting'];

const pct = (x) => `${Math.round(x * 100)}%`;
const money = (x) => `${x < 0 ? '-' : ''}$${Math.round(Math.abs(x)).toLocaleString('en-US')}`;

export function gatherWeek(db, fromDay, toDay) {
  const statAt = (day) => {
    const row = db.prepare('SELECT json FROM stats WHERE day = ?').get(day);
    return row ? JSON.parse(row.json) : null;
  };
  const start = statAt(Math.max(0, fromDay - 1));
  const end = statAt(toDay);
  const base = statAt(0);
  const events = db.prepare(`SELECT day, kind, text FROM events WHERE day BETWEEN ? AND ? AND kind IN (${NOTABLE.map(() => '?').join(',')}) ORDER BY id`)
    .all(fromDay, toDay, ...NOTABLE);
  const counts = {};
  for (const e of events) counts[e.kind] = (counts[e.kind] || 0) + 1;
  const jobMoves = db.prepare("SELECT kind, COUNT(*) AS n FROM events WHERE day BETWEEN ? AND ? AND kind IN ('hired','left_job','moved_job') GROUP BY kind").all(fromDay, toDay);
  const decisions = db.prepare(`SELECT d.day, d.kind, d.choice, d.reason, d.source, d.citizen_id AS citizenId FROM decisions d WHERE d.day BETWEEN ? AND ? ORDER BY d.id`)
    .all(fromDay, toDay);
  return { start, end, base, events, counts, jobMoves, decisions, fromDay, toDay };
}

function change(a, b, fmt) {
  if (a == null || b == null) return fmt(b);
  return fmt(a) === fmt(b) ? `${fmt(b)} (unchanged)` : `${fmt(a)} to ${fmt(b)}`;
}

// The facts as plain lines. Used as the report itself when the AI is unavailable, and as the AI's source.
export function factsText(f, names = {}) {
  const lines = [];
  const { start, end } = f;
  if (end) {
    lines.push(`People: ${change(start && start.population, end.population, (x) => x)}. Adults working: ${change(start && 1 - start.unemployment, 1 - end.unemployment, pct)}.`);
    lines.push(`Town treasury: ${change(start && start.treasury, end.treasury, money)}. Income tax ${pct(end.incomeTax)}, sales tax ${pct(end.salesTax)}.`);
    const b = f.base;
    const was = (now, then, d = 2) => (b ? `$${now.toFixed(d)} (started at $${then.toFixed(d)})` : `$${now.toFixed(d)}`);
    lines.push(`Prices now: food ${was(end.foodPrice, b && b.foodPrice)}, goods ${was(end.goodsPrice, b && b.goodsPrice)}, services ${was(end.servicesPrice, b && b.servicesPrice)}. Prices above their starting level mean scarcity; below means plenty.`);
    lines.push(`Wealth gap ${end.gini.toFixed(2)} (0 is equal, 1 is one person owning everything). Average adult savings ${b ? `${money(end.avgCash)} (started at ${money(b.avgCash)})` : money(end.avgCash)}.`);
    if (end.hungry > 0) lines.push(`${end.hungry} people went hungry at some point.`);
  }
  const c = f.counts;
  const bits = [];
  if (c.birth) bits.push(`${c.birth} ${c.birth === 1 ? 'birth' : 'births'}`);
  if (c.death) bits.push(`${c.death} ${c.death === 1 ? 'death' : 'deaths'}`);
  if (c.partnered) bits.push(`${c.partnered} new ${c.partnered === 1 ? 'couple' : 'couples'}`);
  if (c.business_founded) bits.push(`${c.business_founded} new ${c.business_founded === 1 ? 'business' : 'businesses'}`);
  const moves = Object.fromEntries(f.jobMoves.map((m) => [m.kind, m.n]));
  if (moves.left_job) bits.push(`${moves.left_job} lost or left a job`);
  if (moves.hired) bits.push(`${moves.hired} took a job`);
  if (bits.length) lines.push(`Happenings: ${bits.join(', ')}.`);
  for (const e of f.events.slice(0, 14)) lines.push(`Day ${e.day}: ${e.text}`);
  for (const d of f.decisions.filter((x) => x.source === 'ai').slice(0, 6)) {
    const who = names[d.citizenId] || 'Someone';
    lines.push(`Decision, day ${d.day}: ${who} on ${d.kind.replace(/_/g, ' ')} chose "${String(d.choice).replace(/_/g, ' ')}": ${d.reason}`);
  }
  return lines.join('\n');
}

export function plainReport(f, names = {}) {
  const head = `Days ${f.fromDay} to ${f.toDay}.`;
  return `${head}\n${factsText(f, names)}`;
}

export const NARRATOR_SYSTEM = `You write the weekly report for a small private colony simulation, for the person who runs it.
Use only the facts given and do not invent anything. Write 4 to 6 plain sentences in a warm, clear, slightly literary style, like a short newspaper column. Mention the most important people by name. Say what went well, what worries you, and what to watch next.
Write every money amount with a dollar sign (for example $494 or $6.55) and every percentage with a percent sign (for example 83%, never "83 percent").
No markdown, no lists, no headings. Reply with the report text only.`;

export function narrationPrompt(f, names = {}) {
  return `Week covering colony days ${f.fromDay} to ${f.toDay}.\n\nFacts:\n${factsText(f, names)}\n\nWrite the weekly report.`;
}
