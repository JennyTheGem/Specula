import { cpus, totalmem } from "node:os";
import type { NewServer } from "../../shared/contract.ts";
import { versionRow, type VersionRow } from "../../shared/minecraftVersions.ts";
import { LEAST_MEMORY, newServerId, OWN_MEMORY } from "../../shared/newServer.ts";
import { nameProblem } from "../../shared/text.ts";
import { TYPED } from "./auth/signIn.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { hasServerFolder, serverFiles, ServerFolderError } from "./serverFiles.ts";

/** What a browser sends for a new server, in the setup and later. */
export const NEW_SERVER = {
  type: "object",
  additionalProperties: false,
  required: ["name", "type", "version", "memory"],
  properties: { name: TYPED, type: TYPED, version: TYPED, memory: { type: "integer", minimum: LEAST_MEMORY } },
};

/** Whole GB, rounded down: a limit has to fit into what is really there. Never less than a server needs, or a small machine could not finish the setup. */
export const hostMemory = () => Math.max(LEAST_MEMORY, Math.floor(totalmem() / 2 ** 30));

/** All of the machine, also where Specula's own container may use fewer. */
export const hostCores = () => cpus().length;

/** What is left of it for all servers. From the exact number: from hostMemory() the warning would come up to 1 GB too early. */
export const serverMemory = () => Math.floor(totalmem() / 2 ** 30 - OWN_MEMORY);

/** Throws a Refusal, or gives the line of the table it will be made from. Another server can have taken the name since: ask again in the change that writes it. */
export function checkNewServer(db: Db, { name, type, version, memory }: NewServer): VersionRow {
  const others = db.prepare<[], { name: string }>("SELECT name FROM servers WHERE removedAt IS NULL").all();
  const row = versionRow(type, version);
  if (nameProblem(name, []) || memory > hostMemory() || !row?.offered) throw new Refusal("invalid");
  if (nameProblem(name, others)) throw new Refusal("taken");
  return row;
}

/** The first free one of the range. Throws when all are taken. */
function nextPort({ db, config }: Parts) {
  const taken = new Set(db.prepare<[], number | null>("SELECT port FROM servers WHERE removedAt IS NULL").pluck().all());
  for (let port = config.serverPorts.from; port <= config.serverPorts.to; port++) if (!taken.has(port)) return port;
  throw new Refusal("portsFull");
}

/** Makes the folder of a new server, then work writes its row in a change. When that throws the folder goes again, so no row is without one. When Specula ends in between, an empty folder is left and nothing else. Backups of an earlier server with this id are in its list right away. */
export async function withFolder<T>(parts: Parts, name: string, work: (id: string) => T): Promise<T> {
  const { db, config, backups } = parts;
  const known = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ?");
  for (;;) {
    // A folder that is there holds the world of another one.
    const id = newServerId(name, (id) => known.get(id) !== undefined || hasServerFolder(config.dataDir, id));
    const files = serverFiles(config.dataDir, id);
    try {
      await files.create();
    } catch (error) {
      // Another one was faster and has the id now.
      if (error instanceof ServerFolderError && error.problem === "taken") continue;
      throw error;
    }
    let made: T;
    try {
      made = work(id);
    } catch (error) {
      await files.undoCreate();
      throw error;
    }
    backups.begin(id);
    return made;
  }
}

/** Writes a new server, which is stopped. Its container is made at the first start, with the port, loader and installer that are saved here. */
export function writeServer(parts: Parts, id: string, { name, type, version, memory }: NewServer, { loader, installer }: VersionRow) {
  const { db, clock } = parts;
  db.prepare("INSERT INTO servers (id, name, type, version, loader, installer, memory, port, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, name.trim(), type, version, loader, installer, memory, nextPort(parts), clock());
}

/** At each start: servers from before they had a port get their folder and a port, the oldest first. With no port left it tries again at the next start. */
export async function completeServers(parts: Parts) {
  const { db, config } = parts;
  for (const id of db.prepare<[], string>("SELECT id FROM servers WHERE port IS NULL AND removedAt IS NULL ORDER BY createdAt, rowid").pluck().all()) {
    if (!hasServerFolder(config.dataDir, id)) await serverFiles(config.dataDir, id).create();
    try {
      db.prepare("UPDATE servers SET port = ? WHERE id = ?").run(nextPort(parts), id);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return;
    }
  }
}
