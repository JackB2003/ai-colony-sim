import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { makeRng } from '../src/rng.js';
import { createWorld } from '../src/world.js';
import { tick } from '../src/engine.js';
import { makeDefaultResolver } from '../src/decisions.js';
import { computeStats } from '../src/stats.js';
import { openDb, saveDay, loadState } from '../src/db.js';

async function run(world, rng, days, db) {
  const resolve = makeDefaultResolver(rng);
  for (let i = 0; i < days; i++) {
    const events = [];
    await tick(world, rng, resolve, (kind, citizenId, text) => events.push({ day: world.day, kind, citizenId, text }));
    if (db) saveDay(db, world, rng.state(), computeStats(world), events);
  }
}

test('the same seed gives the same colony', async () => {
  const a = makeRng(3); const wa = createWorld(a); await run(wa, a, 120);
  const b = makeRng(3); const wb = createWorld(b); await run(wb, b, 120);
  assert.equal(JSON.stringify(wa), JSON.stringify(wb));
});

test('two years run without breaking the money check, and the colony survives', async () => {
  // The engine checks every day that money is neither created nor destroyed and throws if it is.
  const rng = makeRng(1);
  const world = createWorld(rng);
  await run(world, rng, 730);
  assert.ok(computeStats(world).population > 0);
});

test('stopping and resuming from the database gives the same colony as running straight through', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'colony-test-'));
  try {
    const rngA = makeRng(7); const straight = createWorld(rngA); await run(straight, rngA, 200);
    const db = openDb(path.join(dir, 'resume.db'));
    const rngB = makeRng(7); const part = createWorld(rngB); await run(part, rngB, 80, db);
    const saved = loadState(db);
    await run(saved.world, makeRng(saved.rngState), 120, db);
    assert.equal(JSON.stringify(straight), JSON.stringify(saved.world));
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

async function startServer(env) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'colony-srv-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), COLONY_DB: path.join(dir, 'c.db'), COLONY_AI: 'off', COLONY_SEED: '5', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  for (let i = 0; i < 100 && !out.includes('listening'); i++) await new Promise((r) => setTimeout(r, 50));
  return { port, stop: async () => { child.kill(); await once(child, 'exit'); rmSync(dir, { recursive: true, force: true }); } };
}

test('read-only mode refuses control requests and sends security headers', async () => {
  const s = await startServer({ COLONY_READ_ONLY: '1' });
  try {
    const base = `http://127.0.0.1:${s.port}`;
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.readOnly, true);
    const control = await fetch(`${base}/api/control`, { method: 'POST', headers: { 'x-requested-with': 'colony', 'content-type': 'application/json' }, body: '{"action":"tick"}' });
    assert.equal(control.status, 403);
    const page = await fetch(base);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  } finally { await s.stop(); }
});

test('unknown Host headers are refused and path traversal finds nothing', async () => {
  const s = await startServer({});
  try {
    const res = await new Promise((resolve, reject) => {
      import('node:http').then(({ default: http }) => {
        http.get({ host: '127.0.0.1', port: s.port, path: '/', headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
      });
    });
    assert.equal(res, 421);
    const trav = await fetch(`http://127.0.0.1:${s.port}/..%2f..%2fetc%2fpasswd`);
    assert.equal(trav.status, 404);
  } finally { await s.stop(); }
});
