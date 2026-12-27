import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

// Append only: a shipped entry never changes, its position is the schema version.
const migrations: string[] = [];

export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db, migrations);
  return db;
}

export function migrate(db: Db, steps: string[]) {
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version > steps.length) throw new Error(`Database is at version ${version}, this Specula only knows ${steps.length}. Update Specula.`);
  db.transaction(() => {
    for (const sql of steps.slice(version)) db.exec(sql);
    db.pragma(`user_version = ${steps.length}`);
  })();
}
