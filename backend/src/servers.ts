import type { ServerType } from "../../shared/contract.ts";
import type { GameSettings } from "../../shared/game.ts";
import { ruleTime, UNTIL_RULES, type RuleKey } from "../../shared/gameRules.ts";
import { isServerName } from "../../shared/playerName.ts";
import type { JoinRequest, Player as Online, SavedCommand, Server, ServerState, Trouble } from "../../shared/server.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import type { Player } from "./mojang.ts";
import { readSettings, type Settings } from "./settings.ts";
import type { Playing } from "./whoPlays.ts";

type Ran = { game: GameSettings; version: string };
type Row = { id: string; name: string; type: ServerType; version: string; memory: number; port: number | null; createdAt: number; state: ServerState; stateSince: number | null; trouble: Trouble | null; ranWith: string | null; online: string | null };

/** Whether something that is saved only counts from the next start on. */
function waits(ran: Ran, game: GameSettings, version: string) {
  const isNow = (key: string) => (UNTIL_RULES as readonly string[]).includes(key) && ruleTime(key as RuleKey, ran.version, version) === "now";
  const keys = Object.keys(game) as (keyof GameSettings)[];
  return ran.version !== version || keys.some((key) => game[key] !== ran.game[key] && !isNow(key));
}

/** Who played before Specula started again shows only once the server said so. */
function playersOf({ state, online }: Pick<Row, "state" | "online">): { online: Online[]; onlineKnown: boolean } {
  if (state === "offline" || state === "crashed") return { online: [], onlineKnown: true };
  if (state === "starting" || online === null) return { online: [], onlineKnown: false };
  return { online: (JSON.parse(online) as Playing[]).map(({ name, joinedAt }) => ({ name, joinedAt })), onlineKnown: true };
}

/** The oldest first. */
export const commandsOf = (db: Db, id: string) => db.prepare<[string], SavedCommand>("SELECT id, name, command FROM commands WHERE server = ? ORDER BY rowid").all(id);

/** The newest first. The Discord id of who asks stays here. */
const requestsOf = (db: Db, server: string) =>
  db.prepare<[string], { id: number; name: string; discord: string | null; at: number; note: string | null }>("SELECT id, name, discordName AS discord, at, note FROM joinRequests WHERE server = ? ORDER BY id DESC").all(server)
    .map(({ id, note, ...request }): JoinRequest => ({ id: String(id), ...request, ...(note !== null && { note }) }));

/** As in its file, the newest first. */
export const whitelistOf = (db: Db, id: string) => db.prepare<[string], Player>("SELECT uuid, name FROM whitelist WHERE server = ? ORDER BY rowid DESC").all(id);

/** What a page calls each of them: the id for a name that is none, and for the older one of two with the same. */
export function shownPlayers(list: Player[]) {
  const names = new Set<string>();
  return list.map(({ uuid, name }) => {
    const key = name.toLowerCase();
    const shown = isServerName(name) && !names.has(key) ? name : uuid;
    names.add(key);
    return { uuid, shown };
  });
}

/** What a server is right now, with everything on it. serverControl.ts writes its state and who plays. */
const serverOf = ({ id, name, type, version, memory, port, createdAt, state, stateSince, trouble, ranWith, online }: Row, { join, game }: Settings, commands: SavedCommand[], whitelist: Player[], requests: JoinRequest[], { publicUrl }: Config, ran: Ran | null = ranWith === null ? null : JSON.parse(ranWith)): Server => ({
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
  restartNeeded: ran !== null && waits(ran, game, version),
  maxPlayers: (ran?.game ?? game).maxPlayers,
  memory: { used: 0, limit: memory },
  cpu: 0,
  ...playersOf({ state, online }),
  whitelist: shownPlayers(whitelist).map(({ shown }) => shown),
  banned: [],
  operators: [],
  requests,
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
  commands,
  nextJob: null,
  mods: null,
});

const THERE = "SELECT id, name, type, version, memory, port, createdAt, state, stateSince, trouble, ranWith, online FROM servers WHERE removedAt IS NULL";
/** Every server that was not removed, the oldest first. */
export const allServers = (db: Db, config: Config): Server[] => db.prepare<[], Row>(`${THERE} ORDER BY createdAt, rowid`).all().map((row) => serverOf(row, readSettings(db, row.id), commandsOf(db, row.id), whitelistOf(db, row.id), requestsOf(db, row.id), config));

/** One of them, for an event about it. It has to be there. */
export const serverNow = (db: Db, config: Config, id: string): Server => serverOf(db.prepare<[string], Row>(`${THERE} AND id = ?`).get(id)!, readSettings(db, id), commandsOf(db, id), whitelistOf(db, id), requestsOf(db, id), config);
