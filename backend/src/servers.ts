import type { ServerType } from "../../shared/contract.ts";
import type { Server, ServerState, Trouble } from "../../shared/server.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { readSettings, type Settings } from "./settings.ts";

type Row = { id: string; name: string; type: ServerType; version: string; memory: number; port: number | null; createdAt: number; state: ServerState; stateSince: number | null; trouble: Trouble | null };

/** What a server is right now, with everything on it. serverControl.ts writes its state, nothing is known yet about who plays. */
const serverOf = ({ id, name, type, version, memory, port, createdAt, state, stateSince, trouble }: Row, { join, game }: Settings, { publicUrl }: Config): Server => ({
  id,
  name,
  type,
  version,
  world: null,
  address: publicUrl === null ? "" : new URL(publicUrl).hostname + (port === null || port === 25565 ? "" : `:${port}`),
  accent: null,
  icon: null,
  state,
  since: stateSince ?? createdAt,
  trouble,
  // Nothing does that yet.
  restartAfterCrash: false,
  restartNeeded: false,
  // The saved one as long as nothing runs, else the one it was started with.
  maxPlayers: game.maxPlayers,
  memory: { used: 0, limit: memory },
  cpu: 0,
  online: [],
  whitelist: [],
  banned: [],
  operators: [],
  requests: [],
  links: join.links ? [] : null,
  joinNote: join.note,
  reports: null,
  discordBans: null,
  discordNames: [],
  backups: [],
  backingUp: false,
  restoring: null,
  restored: null,
  map: null,
  countdown: null,
  maintenance: null,
  commands: [],
  nextJob: null,
  mods: null,
});

const THERE = "SELECT id, name, type, version, memory, port, createdAt, state, stateSince, trouble FROM servers WHERE removedAt IS NULL";
/** Every server that was not removed, the oldest first. */
export const allServers = (db: Db, config: Config): Server[] => db.prepare<[], Row>(`${THERE} ORDER BY createdAt, rowid`).all().map((row) => serverOf(row, readSettings(db, row.id), config));

/** One of them, for an event about it. It has to be there. */
export const serverNow = (db: Db, config: Config, id: string): Server => serverOf(db.prepare<[string], Row>(`${THERE} AND id = ?`).get(id)!, readSettings(db, id), config);
