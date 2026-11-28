<div align="center">

# AI Colony

**A small colony where every citizen is an AI agent, and nobody is allowed to nudge it.**

The economy, aging, births and deaths are plain code. The AI is only asked at the moments that matter to a person: who to vote for, whether to set taxes, whether to have a child, whether to start a business. One real hour is one colony day.

[![CI](https://github.com/JackB2003/ai-colony-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/JackB2003/ai-colony-sim/actions/workflows/ci.yml)
![Node 22.5+](https://img.shields.io/badge/node-%3E%3D22.5-3c873a)
![Dependencies: none](https://img.shields.io/badge/runtime%20dependencies-none-2ea44f)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

<img src="docs/images/viewer.png" alt="The AI Colony viewer: a pixel-art map of a farm, workshop, tavern, town hall and homes, with live stats, a weekly report and charts" width="880">

</div>

## What it is

A hobby project about AI behaviour. Sixteen people start with jobs, homes and a town hall. They earn wages, pay taxes, buy food, goods and services, have children, grow old and vote. You watch it through a small pixel-art viewer. There is deliberately no way to nudge it: the only controls are Pause, Resume and Next day.

- **Plain-code economy.** Three products (food, goods, services), three business types, wages, income and sales tax, an unemployment benefit, food assistance and a public works crew. Money is never created or destroyed: the engine checks the total every day and stops if it changes.
- **AI at key moments only.** Votes, tax reviews, having a child and starting a business go to Claude (Haiku, small and cheap on purpose). Job choices stay plain code because they happen too often. Every AI decision is stored with the reason it gave and shown in the viewer.
- **Budgeted.** A daily cap on AI calls (60 by default) and an automatic switch back to plain rules when your Claude usage is high, so it cannot crowd out your other work. If the AI is unavailable the colony simply uses the rules.
- **A written record.** Daily colony statistics, a daily snapshot of every citizen, every notable event (these become each person's memories), every decision with its reason, and a written report every 7 colony days. Reports are written by the AI when it is allowed to run, and as a plain factual summary otherwise, so no week is ever blank.
- **Deterministic and resumable.** The same seed gives the same colony, and stopping and restarting continues exactly where it left off.

<table>
  <tr>
    <td><img src="docs/images/viewer-mobile.png" alt="The viewer on a phone" width="260"></td>
    <td valign="top">

**Try it without any AI**

```bash
git clone https://github.com/JackB2003/ai-colony-sim.git
cd ai-colony-sim
COLONY_AI=off TICK_MS=2000 npm start
```

Open <http://127.0.0.1:3033>. With `TICK_MS=2000` a colony day passes every two seconds, so you can watch an economy form in a few minutes.

</td>
  </tr>
</table>

## Run it for real

You need **Node 22.5 or newer** (it uses the built-in `node:sqlite`; there is nothing to install). For AI decisions you also need [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in. The colony uses that login, never an API key.

```bash
npm start                      # one colony day per real hour, AI on when `claude` is available
COLONY_AI=off npm start        # plain rules only
COLONY_READ_ONLY=1 npm start   # watch-only viewer, safe to publish (see Security)
npm test                       # five tests: determinism, money check, save/resume, server safety
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3033` | Port on `127.0.0.1`. |
| `TICK_MS` | one hour | Real time per colony day. |
| `MAX_DAYS` | `730` | The colony pauses itself here (two colony years) so it can be evaluated. |
| `COLONY_SEED` | random | Seed for a new colony. |
| `COLONY_DB` | `data/colony.db` | SQLite file. Back it up before deleting anything. |
| `COLONY_AI` | on | `off` for plain rules only. |
| `COLONY_AI_MODEL` | `claude-haiku-5-5` | Model used for decisions. |
| `COLONY_AI_DAILY_CAP` | `60` | Maximum AI calls per real day. |
| `COLONY_AI_PAUSE_5H` / `_7D` | `0.7` / `0.8` | Stop asking the AI above this share of your 5-hour or weekly Claude limit. |
| `COLONY_READ_ONLY` | off | Refuse Pause / Resume / Next day and hide the buttons. |
| `ALLOWED_HOSTS` | none | Extra host names allowed in the `Host` header (your domain behind a proxy). |

For a long-running colony, `ecosystem.config.cjs` is an example PM2 config.

## Watching it publicly costs no extra AI

Viewing the colony never calls the AI. Only the colony's own clock does, under the daily cap, and it runs once no matter how many people look. A public page should be this same process in `COLONY_READ_ONLY=1` mode behind a reverse proxy with rate limiting, not a second copy of the simulation.

## How the economy works

- Three products: food (everyone, daily), goods (every 2.5 days) and services (every 5 days). One business of each kind to start: a farm, a workshop and a tavern.
- Starting prices are calculated from the wage so each worker's output is worth 1.2x their wage. Prices then move inside a band (0.85x to 2x the starting price): up on a stock-out or shortage, down on oversupply.
- Wages are the living wage plus a premium that grows while jobs go unfilled. Firms size their staff to what the market actually buys and work down stockpiles.
- Income tax is withheld from wages and sales tax is added to purchases. Both go to the town treasury, and the president reviews the rates monthly within bounds.
- The town pays its own staff, an unemployment benefit and food assistance, hires a public works crew from the unemployed while the treasury is healthy, and spends any surplus on public works.
- People with savings spend a share of them on services, so money keeps circulating.

Across 12 seeds over 730 days with plain-code decisions the colony survived every time, with unemployment around 1.5% and taxes settling at 9 to 17%. The rough edges are listed in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Layout

```
src/config.js      every tunable number
src/world.js       the starting colony and price calibration
src/engine.js      the daily tick
src/decisions.js   plain-code answers for every decision type
src/ai.js          the AI layer: wraps the rules, enforces caps and the usage pause
src/server.js      the live clock, the API and the static server
src/db.js          SQLite save and load
public/            the pixel-art viewer
scripts/           headless runs, many-seed sweeps, flow and trace tools
test/              node:test suites
```

Headless runs: `node scripts/run.js --days 730 --seed 1 --every 90` (add `--events` for the chronicle), `node scripts/sweep.js --seeds 12`, `node scripts/flows.js --days 200 --every 10`.

## Security

Binds to `127.0.0.1`, refuses unknown `Host` headers, sends a strict Content-Security-Policy, and has a watch-only mode for public pages. The AI process gets no tools and sees only simulation state. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
