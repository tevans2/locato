// An in-memory stand-in for Cloudflare D1 on Node's built-in SQLite (D1 is SQLite), with the real
// migrations applied, so the collector's and the report's SQL run for real in tests.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { D1Database, D1PreparedStatement } from "../../worker/db";

const MIGRATIONS = path.resolve(__dirname, "../../worker/migrations");

export function memoryD1(): D1Database & { raw: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(path.join(MIGRATIONS, f), "utf8"));

  const statement = (sql: string, params: SQLInputValue[] = []): D1PreparedStatement => ({
    bind: (...values) => statement(sql, values as SQLInputValue[]),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    run: async () => db.prepare(sql).run(...params),
  });

  return {
    raw: db,
    prepare: (sql) => statement(sql),
    // D1 runs a batch as one transaction.
    batch: async <T>(statements: D1PreparedStatement[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.all<T>());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}
