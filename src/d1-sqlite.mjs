// A D1-compatible shim over Node's built-in node:sqlite, for local dev and tests without Cloudflare credentials.
// Implements the subset Verdict uses: prepare().bind().all()/first()/run(), batch() (atomic) and exec().
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    return new Statement(this.db, this.sql, params.map((p) => (p === undefined ? null : typeof p === "boolean" ? Number(p) : p)));
  }
  _prepared() {
    return this.db.sqlite.prepare(this.sql);
  }
  _all() {
    const rows = this._prepared().all(...this.params).map((r) => ({ ...r }));
    return { success: true, results: rows, meta: { changes: 0 } };
  }
  _run() {
    const info = this._prepared().run(...this.params);
    return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
  _exec() {
    return /^\s*(select|with|pragma)\b/i.test(this.sql) || /\breturning\b/i.test(this.sql) ? this._all() : this._run();
  }
  async all() { return this._all(); }
  async run() { return this._exec(); }
  async first(column) {
    const row = this._all().results[0] ?? null;
    return column && row ? row[column] : row;
  }
  async raw() { return this._all().results.map((r) => Object.values(r)); }
}

export class D1Database {
  constructor(path = ":memory:") {
    this.sqlite = new DatabaseSync(path);
    this.sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  }
  prepare(sql) { return new Statement(this, sql); }
  /** Like D1: every statement runs in one transaction, and any failure rolls the whole batch back. */
  async batch(statements) {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const out = statements.map((s) => s._exec());
      this.sqlite.exec("COMMIT");
      return out;
    } catch (err) {
      this.sqlite.exec("ROLLBACK");
      throw err;
    }
  }
  async exec(sql) {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0 };
  }
  close() { this.sqlite.close(); }
}

/**
 * Apply migrations/NNNN_*.sql in order, once each, recording them in `d1_migrations` as wrangler does, so a local
 * database follows the same path as `wrangler d1 migrations apply`.
 */
export function applyMigrations(db, dir) {
  db.sqlite.exec("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  const done = new Set(db.sqlite.prepare("SELECT name FROM d1_migrations").all().map((r) => r.name));
  const applied = [];
  for (const name of readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort()) {
    if (done.has(name)) continue;
    db.sqlite.exec("BEGIN");
    try {
      db.sqlite.exec(readFileSync(join(dir, name), "utf8"));
      db.sqlite.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
      db.sqlite.exec("COMMIT");
    } catch (err) {
      db.sqlite.exec("ROLLBACK");
      throw new Error(`migration ${name} failed: ${err.message}`);
    }
    applied.push(name);
  }
  return applied;
}
