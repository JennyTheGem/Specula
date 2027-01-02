// Puts a copy of Specula's own database back, for cli/restore-own.ts. See "Own database" in docs/agents/servers.md.
import { chmodSync, constants, copyFileSync, existsSync, linkSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import Database from "better-sqlite3";
import { plain } from "../../shared/text.ts";
import { createActivityLog } from "./activity.ts";
import { StartError } from "./config.ts";
import { STILL_RUNS } from "./dataFolder.ts";
import { isAsMade, migrate, migrations, type Db } from "./db.ts";
import { checkCopy, CopyError, emptyTables, hasOwner, partIn, problemOf, removePart, tablesOf, toDisk } from "./ownCopies.ts";

const codeOf = (error: unknown) => (error as { code?: string }).code ?? "";
const dayOf = (path: string) => /^specula-(\d{4}-\d\d-\d\d)\.db$/.exec(basename(path))?.[1] ?? statSync(path).mtime.toISOString().slice(0, 10);

/** The copies in this folder, the newest first. */
export function copiesIn(folder: string) {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[^.].*\.db$/.test(entry.name))
      .map(({ name }) => ({ name, day: dayOf(join(folder, name)), bytes: statSync(join(folder, name)).size }))
      .sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name));
  } catch (error) {
    if (codeOf(error) === "ENOENT") return [];
    throw new StartError(`Specula cannot look into ${folder} (${codeOf(error)}), so it cannot say which copies there are.`);
  }
}

/** tables: what it had before it was updated. */
export type Copy = { db: Db; name: string; day: string; tables: Set<string> };

/** Reads a copy into memory, checks it and updates it there to this version, so the file stays as it is. file: the present database. Throws a StartError. */
export function readCopy(path: string, file: string): Copy {
  const name = basename(path);
  const refuse = (why: string) => new StartError(`${why} Nothing was changed.`);
  const found = statSync(path, { throwIfNoEntry: false });
  if (!found) throw refuse(`There is no file ${path}.`);
  if (!found.isFile()) throw refuse(`${path} is no file.`);
  if (existsSync(file) && realpathSync(path) === realpathSync(file)) throw refuse(`${path} is the database that Specula uses now.`);
  if (statSync(`${path}-wal`, { throwIfNoEntry: false })?.size) throw refuse(`${name} is no whole copy: a part of it lies beside it in ${name}-wal. Take one from the list of "npm run restore-own".`);
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw refuse(`Specula cannot read ${path} (${codeOf(error)}).`);
  }
  // A plain copy of a database in use says that a second file belongs to it. In memory there is none.
  if (bytes[18] === 2 && bytes[19] === 2) bytes.fill(1, 18, 20);
  let db: Db | undefined;
  try {
    db = new Database(bytes);
    // Before the update, which moves rows too.
    db.pragma("secure_delete = ON");
    checkCopy(db);
  } catch (error) {
    const { code } = ((error as Error).cause ?? error) as { code?: string };
    if (code === "SQLITE_NOTADB" || !bytes.length) throw refuse(`${name} is no database.`);
    throw refuse(code === undefined && db && !hasOwner(db) ? `${name} has no main owner, so it is no copy of a Specula that was set up.` : `${name} is damaged. Take another copy.`);
  }
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version > migrations.length) throw refuse(`${name} was made by a newer version of Specula. Update Specula, then try again.`);
  if (version < 1) throw refuse(`${name} is no database of Specula.`);
  const tables = tablesOf(db);
  try {
    migrate(db, migrations);
  } catch (error) {
    throw refuse(`${name} cannot be updated to this version of Specula: ${plain((error as Error).message, 200)}.`);
  }
  if (!isAsMade(db)) throw refuse(`Someone changed ${name}: it has parts that Specula did not make, and those could let someone in. Take another copy.`);
  db.pragma("foreign_keys = ON");
  return { db, name, day: dayOf(path), tables };
}

/** What follows the game and not the day of the copy. Maintenance first: with it whitelist.json has only the guests. */
const LISTS = ["maintenance", "whitelist", "bans", "banTries", "operators"];
type Row = Record<string, string | number | null>;
/** Every server a database ever had, those that were removed, and the rows in each of LISTS. One that is damaged is not in there: then the rows of the copy stay until the next look at the game's file. */
export type Lists = { servers: Set<string>; removed: Set<string>; rows: Map<string, Row[]> };
/** What is surely broken. After a full disk or a missing right the old lists must not go into the game. */
const isBroken = (error: unknown) => problemOf(error) === "broken" || /^(EIO|SQLITE_IOERR)/.test(codeOf(error));

/** Runs work with a copy of the present database, since opening that one already changes it, and a broken one loses its -wal. Null when it is gone or surely broken. */
function onTheSide<T>(file: string, work: (db: Db) => T): T | null {
  if (!existsSync(file)) return null;
  const part = partIn(dirname(file));
  let db: Db | undefined;
  try {
    for (const end of ["", "-wal"]) {
      if (!existsSync(file + end)) continue;
      writeFileSync(part + end, "", { flag: "wx", mode: 0o600 });
      copyFileSync(file + end, part + end);
    }
    db = new Database(part, { fileMustExist: true });
    return work(db);
  } catch (error) {
    if (isBroken(error)) return null;
    throw error;
  } finally {
    db?.close();
    removePart(part);
  }
}

/** What the present database says of the game, null when nobody can tell. */
export const readLists = (file: string) =>
  onTheSide(file, (db): Lists | null => {
    const there = tablesOf(db);
    /** Each on its own: one that is damaged says nothing about the others. */
    const read = (table: string) => {
      if (!there.has(table)) return [];
      try {
        return db.pragma(`integrity_check(${table})`, { simple: true }) === "ok" ? db.prepare<[], Row>(`SELECT * FROM ${table} ORDER BY rowid`).all() : null;
      } catch (error) {
        if (isBroken(error)) return null;
        throw error;
      }
    };
    const servers = there.has("servers") ? read("servers") : null;
    const rows = new Map(LISTS.flatMap((table) => {
      const all = read(table);
      return all ? [[table, all]] : [];
    }));
    if (!servers || !rows.has("maintenance") || !rows.has("whitelist")) return null;
    const ids = (all: Row[]) => new Set(all.map(({ id }) => id as string));
    return { servers: ids(servers), removed: ids(servers.filter(({ removedAt }) => removedAt !== null)), rows };
  });

const serversIn = ({ db }: Copy) => db.prepare<[], { id: string; name: string }>("SELECT id, name FROM servers WHERE removedAt IS NULL").all();
/** The servers whose whitelist nobody knows today: that of the copy goes into the game. None when the copy is from before there were whitelists. */
export const unknownIn = (copy: Copy, now: Lists | null) => (copy.tables.has("whitelist") ? serversIn(copy).filter(({ id }) => !now?.servers.has(id)) : []);
/** The servers that were removed since and are back. The files in their folders are newer than the copy, so those count. */
export const backIn = (copy: Copy, now: Lists | null) => serversIn(copy).filter(({ id }) => now?.removed.has(id));

/** Makes the database of the copy the one to go on with. */
function fit(copy: Copy, now: Lists | null, at: number) {
  const { db } = copy;
  const unknown = unknownIn(copy, now);
  db.transaction(() => {
    emptyTables(db, "door", "twice");
    db.exec("UPDATE servers SET shouldRun = 0, crashTries = 0, nextTryAt = NULL");
    const known = serversIn(copy).map(({ id }) => id).filter((id) => now?.servers.has(id));
    for (const [table, rows] of now?.rows ?? []) {
      for (const id of known) db.prepare(`DELETE FROM ${table} WHERE server = ?`).run(id);
      const columns = db.prepare<[string], string>("SELECT name FROM pragma_table_info(?)").pluck().all(table);
      for (const row of rows) {
        if (!known.includes(row.server as string)) continue;
        // The present one can be of another version.
        const names = Object.keys(row).filter((name) => columns.includes(name));
        db.prepare(`INSERT INTO ${table} (${names.join()}) VALUES (${names.map((name) => `@${name}`).join()})`).run(row);
      }
    }
    // holds: the next look writes the whitelist into the game, and from then on its file counts again.
    for (const { id } of unknown) db.prepare("INSERT INTO maintenance (server, since, message, players, holds) VALUES (?, NULL, '', '[]', 1) ON CONFLICT DO UPDATE SET holds = 1").run(id);
    for (const table of ["whitelist", "bans", "operators"]) db.prepare(`INSERT OR IGNORE INTO skins (uuid, neededAt) SELECT uuid, ? FROM ${table}`).run(at);
    createActivityLog(db, () => at).add("script", { kind: "ownCopyPutBack" });
  })();
  checkCopy(db);
}

/** What can lie beside a database. The next one under that name must never find any of it. */
const BESIDE = ["-wal", "-shm", "-journal"];
const ENDS = ["", ...BESIDE];
const keepNames = (folder: string) => {
  // Windows opens no folder.
  if (process.platform !== "win32") toDisk(folder, "r");
};

/** Gives the present database a second name that nobody had, with all that lies beside it. When it throws, nothing has that name. */
function keep(file: string, at: number) {
  const stem = join(dirname(file), `specula-kept-${new Date(at).toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "")}`);
  let kept = `${stem}.db`;
  for (let i = 2; ENDS.some((end) => existsSync(kept + end)); i++) kept = `${stem}-${i}.db`;
  try {
    for (const end of ENDS.filter((end) => existsSync(file + end))) {
      chmodSync(file + end, 0o600);
      try {
        // Works also on a disk that can read no more of it.
        linkSync(file + end, kept + end);
      } catch {
        copyFileSync(file + end, kept + end, constants.COPYFILE_EXCL);
        toDisk(kept + end, "r+");
      }
    }
    keepNames(dirname(file));
    return kept;
  } catch (error) {
    for (const end of ENDS) rmSync(kept + end, { force: true });
    throw error;
  }
}

/** Where it can be cut. Up to "aside" the old database is there, from "placed" on the new one. */
export type Step = "written" | "free" | "kept" | "aside" | "placed";

/** Puts the copy in the place of file, while nobody else has it. Gives where the present one is kept, null when there was none. When it throws, all is as before. Tests cut it at a step. */
export function putBack(copy: Copy, now: Lists | null, file: string, at: number, step: (at: Step) => void = () => {}): string | null {
  const part = partIn(dirname(file));
  let kept: string | null = null;
  try {
    fit(copy, now, at);
    writeFileSync(part, copy.db.serialize(), { flag: "wx", mode: 0o600 });
    step("written");
    toDisk(part, "r+");
    const made = new Database(part, { readonly: true });
    try {
      checkCopy(made);
    } finally {
      made.close();
    }
    release(file);
    step("free");
    kept = keep(file, at);
    step("kept");
    for (const end of BESIDE) rmSync(file + end, { force: true });
    keepNames(dirname(file));
    step("aside");
    renameSync(part, file);
  } catch (error) {
    if (kept)
      for (const end of ENDS.filter((end) => existsSync(kept + end))) {
        if (existsSync(file + end)) rmSync(kept + end);
        else renameSync(kept + end, file + end);
      }
    throw error;
  } finally {
    removePart(part);
  }
  try {
    keepNames(dirname(file));
  } catch (error) {
    process.emitWarning(error as Error);
  }
  step("placed");
  return existsSync(kept) ? kept : null;
}

const oneFile = (db: Db) => db.pragma("journal_mode = DELETE");
/** Takes in the -wal file, which fails while anyone else has the database open. A broken one is not touched. */
function release(file: string) {
  if (!onTheSide(file, oneFile)) return;
  const db = new Database(file, { fileMustExist: true, timeout: 1000 });
  try {
    oneFile(db);
  } catch (error) {
    throw /^SQLITE_(BUSY|LOCKED)/.test(codeOf(error)) ? new StartError(STILL_RUNS) : error;
  } finally {
    db.close();
  }
}

/** One sentence for what the disk refused, null for anything else. */
export function problemIn(error: unknown) {
  const problem = error instanceof CopyError ? error.problem : problemOf(error);
  if (problem === "full") return "The disk is full: make room, then try again. Nothing was changed.";
  if (problem === "folder" || /^E[A-Z]+$/.test(codeOf(error))) return `Specula cannot write into its data folder (${codeOf(error)}). Nothing was changed.`;
  return null;
}
