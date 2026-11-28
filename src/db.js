import fs from 'node:fs';
import nodePath from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// The colony is stored in SQLite so a run survives restarts and the viewer can read it.
export function openDb(path) {
  fs.mkdirSync(nodePath.dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id = 1), day INTEGER, json TEXT);
    CREATE TABLE IF NOT EXISTS stats (day INTEGER PRIMARY KEY, json TEXT);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, day INTEGER, kind TEXT, citizen_id INTEGER, text TEXT, json TEXT);
    CREATE TABLE IF NOT EXISTS decisions (id INTEGER PRIMARY KEY AUTOINCREMENT, day INTEGER, at TEXT, kind TEXT, citizen_id INTEGER, choice TEXT, reason TEXT, source TEXT, ms INTEGER, note TEXT);
    CREATE TABLE IF NOT EXISTS citizen_days (day INTEGER, citizen_id INTEGER, age INTEGER, cash REAL, wage REAL, job TEXT, hunger INTEGER, house_id INTEGER, PRIMARY KEY (day, citizen_id));
    CREATE INDEX IF NOT EXISTS citizen_days_citizen ON citizen_days(citizen_id, day);
    CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, from_day INTEGER, to_day INTEGER, text TEXT, source TEXT, note TEXT, at TEXT);
    CREATE INDEX IF NOT EXISTS decisions_citizen ON decisions(citizen_id);
    CREATE INDEX IF NOT EXISTS events_day ON events(day);
    CREATE INDEX IF NOT EXISTS events_citizen ON events(citizen_id);
  `);
  return db;
}

export function saveDay(db, world, rngState, stat, events) {
  db.exec('BEGIN');
  try {
    db.prepare('INSERT OR REPLACE INTO state (id, day, json) VALUES (1, ?, ?)').run(
      world.day, JSON.stringify({ world, rngState }),
    );
    db.prepare('INSERT OR REPLACE INTO stats (day, json) VALUES (?, ?)').run(stat.day, JSON.stringify(stat));
    snapshotDay(db, world);
    const ins = db.prepare('INSERT INTO events (day, kind, citizen_id, text, json) VALUES (?, ?, ?, ?, ?)');
    for (const e of events) ins.run(e.day, e.kind, e.citizenId ?? null, e.text, e.data ? JSON.stringify(e.data) : null);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function loadState(db) {
  const row = db.prepare('SELECT json FROM state WHERE id = 1').get();
  return row ? JSON.parse(row.json) : null;
}

export function getMeta(db, key, fallback = null) {
  const row = db.prepare('SELECT v FROM meta WHERE k = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.v); } catch { return fallback; }
}

export function setMeta(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').run(key, JSON.stringify(value));
}

export function logDecision(db, d) {
  db.prepare('INSERT INTO decisions (day, at, kind, citizen_id, choice, reason, source, ms, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(d.day, new Date().toISOString(), d.kind, d.citizenId ?? null, String(d.choice), d.reason || '', d.source, d.ms || 0, d.note || null);
}

// What a citizen remembers: their own recent life events, newest last.
export function memoryOf(db, citizenId, limit = 8) {
  const rows = db.prepare(
    "SELECT day, text FROM events WHERE citizen_id = ? AND kind != 'decision' ORDER BY id DESC LIMIT ?",
  ).all(citizenId, limit);
  return rows.reverse();
}

// One row per living citizen per day, so any person's savings, pay and work can be charted later.
export function snapshotDay(db, world) {
  const ins = db.prepare('INSERT OR REPLACE INTO citizen_days (day, citizen_id, age, cash, wage, job, hunger, house_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const c of world.citizens) {
    if (!c.alive) continue;
    const biz = c.job && c.job.type === 'biz' ? world.businesses.find((b) => b.id === c.job.id) : null;
    const job = !c.job ? '' : c.job.type === 'gov' ? `Town ${c.job.role}` : `${c.job.role} at ${biz ? biz.name : 'a business'}`;
    ins.run(world.day, c.id, Math.floor(c.age / 365), Math.round(c.cash * 100) / 100, Math.round(c.wage * 100) / 100, job, c.hunger, c.houseId ?? null);
  }
}

export function hasSnapshot(db, day) {
  return !!db.prepare('SELECT 1 FROM citizen_days WHERE day = ? LIMIT 1').get(day);
}

export function citizenHistory(db, citizenId) {
  return db.prepare('SELECT day, cash, wage, job, hunger FROM citizen_days WHERE citizen_id = ? ORDER BY day').all(citizenId);
}

export function saveReport(db, r) {
  db.prepare('INSERT INTO reports (from_day, to_day, text, source, note, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(r.fromDay, r.toDay, r.text, r.source, r.note || null, new Date().toISOString());
}

export function listReports(db, limit = 20) {
  return db.prepare('SELECT id, from_day AS fromDay, to_day AS toDay, text, source, note, at FROM reports ORDER BY id DESC LIMIT ?').all(limit);
}

export function hasReport(db, toDay) {
  return !!db.prepare('SELECT 1 FROM reports WHERE to_day = ? LIMIT 1').get(toDay);
}
