import { totalmem } from "node:os";
import type { NewServer } from "../../shared/contract.ts";
import { versionRow, type VersionRow } from "../../shared/minecraftVersions.ts";
import { LEAST_MEMORY, newServerId } from "../../shared/newServer.ts";
import { nameProblem } from "../../shared/text.ts";
import { TYPED } from "./auth/signIn.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { hasServerFolder } from "./serverFiles.ts";

/** What a browser sends for a new server, in the setup and later. */
export const NEW_SERVER = {
  type: "object",
  additionalProperties: false,
  required: ["name", "type", "version", "memory"],
  properties: { name: TYPED, type: TYPED, version: TYPED, memory: { type: "integer", minimum: LEAST_MEMORY } },
};

/** Whole GB, rounded down: a limit has to fit into what is really there. Never less than a server needs, or a small machine could not finish the setup. */
export const hostMemory = () => Math.max(LEAST_MEMORY, Math.floor(totalmem() / 2 ** 30));

/** Throws a Refusal, or gives the line of the table it will be made from. Another server can have taken the name since: ask again in the change that writes it. */
export function checkNewServer(db: Db, { name, type, version, memory }: NewServer): VersionRow {
  const others = db.prepare<[], { name: string }>("SELECT name FROM servers WHERE removedAt IS NULL").all();
  const row = versionRow(type, version);
  if (nameProblem(name, []) || memory > hostMemory() || !row?.offered) throw new Refusal("invalid");
  if (nameProblem(name, others)) throw new Refusal("taken");
  return row;
}

/** Writes a new server, which is stopped. Its container is made later, with the loader and installer that are saved here. Returns its id. */
export function writeServer({ db, clock, config }: Parts, { name, type, version, memory }: NewServer, { loader, installer }: VersionRow): string {
  const known = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ?");
  // A folder that is there holds the world of another one.
  const id = newServerId(name, (id) => known.get(id) !== undefined || hasServerFolder(config.dataDir, id));
  db.prepare("INSERT INTO servers (id, name, type, version, loader, installer, memory, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, name.trim(), type, version, loader, installer, memory, clock());
  return id;
}
