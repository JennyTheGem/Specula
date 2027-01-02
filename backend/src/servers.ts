import type { ServerType } from "../../shared/contract.ts";
import type { GameSettings } from "../../shared/game.ts";
import { ruleTime, UNTIL_RULES, type RuleKey } from "../../shared/gameRules.ts";
import type { ShownState } from "../../shared/bot.ts";
import { typedText } from "../../shared/commandText.ts";
import { isOpenLink } from "../../shared/joinLinks.ts";
import { isServerName, MAX_REASON } from "../../shared/playerName.ts";
import type { Backup, Ban, DiscordBan, JoinLink, JoinRequest, Player as Online, SavedCommand, Server, ServerState, Trouble } from "../../shared/server.ts";
import { plain } from "../../shared/text.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import type { Banned } from "./playerLists.ts";
import { readSettings, type Settings } from "./settings.ts";
import { shownPlaying } from "./whoPlays.ts";

/** memory in GB, cpu in cores or null for no limit. */
export type Limits = { memory: number; cpu: number | null };
type Ran = Limits & { game: GameSettings; version: string };
type Row = Limits & { id: string; name: string; type: ServerType; version: string; port: number | null; createdAt: number; state: ServerState; stateSince: number | null; trouble: Trouble | null; restartAfterCrash: number; nextTryAt: number | null; stopOnLowDisk: number; ranWith: string | null; online: string | null; maintenance: number | null };

/** Whether something that is saved only counts from the next start on. */
function waits(ran: Ran, { game, version, memory, cpu }: Ran) {
  const isNow = (key: string) => (UNTIL_RULES as readonly string[]).includes(key) && ruleTime(key as RuleKey, ran.version, version) === "now";
  const keys = Object.keys(game) as (keyof GameSettings)[];
  return ran.version !== version || ran.memory !== memory || ran.cpu !== cpu || keys.some((key) => game[key] !== ran.game[key] && !isNow(key));
}

function playersOf(row: Pick<Row, "state" | "online">): { online: Online[]; onlineKnown: boolean } {
  const playing = shownPlaying(row);
  return { online: (playing ?? []).map(({ name, joinedAt }) => ({ name, joinedAt })), onlineKnown: playing !== null };
}

/** Since when it is under maintenance, null while it is not. */
const SINCE = "(SELECT since FROM maintenance WHERE server = servers.id) AS maintenance";
/** What everyone in Discord may see of a server. It has to be there. */
export function shownState(db: Db, id: string): ShownState {
  const row = db.prepare<[string], Pick<Row, "state" | "ranWith" | "online" | "maintenance">>(`SELECT state, ranWith, online, ${SINCE} FROM servers WHERE id = ?`).get(id)!;
  const { online, onlineKnown } = playersOf(row);
  const { game }: Pick<Ran, "game"> = row.ranWith === null ? readSettings(db, id) : JSON.parse(row.ranWith);
  return { server: id, state: row.state, players: onlineKnown ? online.length : null, maxPlayers: game.maxPlayers, maintenance: row.maintenance !== null };
}

/** The oldest first. */
export const commandsOf = (db: Db, id: string) => db.prepare<[string], SavedCommand>("SELECT id, name, command FROM commands WHERE server = ? ORDER BY rowid").all(id);

/** The newest first. The Discord id of who asks stays here. */
const requestsOf = (db: Db, server: string) =>
  db.prepare<[string], { id: number; name: string; discord: string | null; at: number; note: string | null }>("SELECT id, name, discordName AS discord, at, note FROM joinRequests WHERE server = ? ORDER BY id DESC").all(server)
    .map(({ id, note, ...request }): JoinRequest => ({ id: String(id), ...request, ...(note !== null && { note }) }));

/** The open links the team made for a server, the newest first. */
export const linksOf = (db: Db, server: string, now: number): JoinLink[] =>
  db
    .prepare<[string], Omit<JoinLink, "direct"> & { direct: number }>('SELECT joinLinks.id, joinLinks.name, accounts.name AS "by", joinLinks.createdAt AS at, until, uses, used, direct, note FROM joinLinks JOIN accounts ON accounts.id = maker WHERE server = ? ORDER BY joinLinks.rowid DESC')
    .all(server)
    .filter((link) => isOpenLink(link, now))
    .map((link) => ({ ...link, direct: link.direct === 1 }));

/** The newest first, by number: the clock can have been set back. */
const backupsOf = (db: Db, server: string) =>
  db.prepare<[string], { number: number; at: number; bytes: number; automatic: number; type: ServerType | null; version: string | null }>("SELECT number, at, bytes, automatic, type, version FROM backups WHERE server = ? ORDER BY number DESC").all(server)
    .map(({ number, at, bytes, automatic, type, version }): Backup => ({ id: String(number), at, size: bytes / 2 ** 30, automatic: automatic === 1, ran: type !== null && version !== null ? { type, version } : null }));

/** As in its file, the newest first. */
export const whitelistOf = (db: Db, id: string) => db.prepare<[string], Player>("SELECT uuid, name FROM whitelist WHERE server = ? ORDER BY rowid DESC").all(id);

/** By name: the game writes its file in no order. */
export const operatorsOf = (db: Db, id: string) => db.prepare<[string], Player>("SELECT uuid, name FROM operators WHERE server = ? ORDER BY name, uuid").all(id);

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

/** Who in Discord is behind a player, the newest first, each player called as on the whitelist, or else as in the list of bans. Whoever has a name there that is someone else's is left out. */
function discordNamesOf(db: Db, server: string, whitelist: Player[], banned: Player[]): Server["discordNames"] {
  // Strangers wait for this too, so each list is gone through once.
  const shown = new Map<string, string | null>();
  const taken = new Set<string>();
  for (const one of [...shownPlayers(whitelist), ...shownPlayers(banned)]) {
    const name = one.shown.toLowerCase();
    if (!shown.has(one.uuid)) shown.set(one.uuid, taken.has(name) ? null : one.shown);
    taken.add(name);
  }
  return db.prepare<[string], { uuid: string; name: string; discord: string }>("SELECT uuid, name, discordName AS discord FROM discordNames WHERE server = ? ORDER BY rowid DESC").all(server).flatMap(({ uuid, name, discord }) => {
    const player = shown.has(uuid) ? shown.get(uuid)! : taken.has(name.toLowerCase()) ? null : name;
    return player === null ? [] : [{ player, discord }];
  });
}

export type BanRow = Banned & { until: number | null; discord: DiscordBan | null };
export const BAN_ROWS = "SELECT uuid, name, reason, source, created, expires, until, discord FROM bans WHERE server = ?";
/** As in its file, the newest first. */
export const bansOf = (db: Db, id: string, most = -1) => db.prepare<[string, number], BanRow>(`${BAN_ROWS} ORDER BY created DESC, rowid DESC LIMIT ?`).all(id, most);
/** What older versions of Minecraft write for a ban without a reason. */
export const NO_REASON = "Banned by an operator.";
/** The pages get so many, the newest: every event about the server has them, and a stream with too much waiting is cut. */
export const SHOWN_BANS = 1000;
function bannedOf(rows: BanRow[]): Ban[] {
  return shownPlayers(rows).map(({ shown }, i) => {
    const { until, expires, reason, discord } = rows[i];
    return { player: shown, until: until ?? expires, reason: reason === null || reason === NO_REASON ? "" : plain(typedText(reason.slice(0, 4 * MAX_REASON)), MAX_REASON), ...(discord && { discord }) };
  });
}

/** What a server is right now, with everything on it. serverControl.ts writes its state and who plays. */
const serverOf = ({ id, name, type, version, memory, cpu, port, createdAt, state, stateSince, trouble, restartAfterCrash, nextTryAt, stopOnLowDisk, ranWith, online, maintenance }: Row, { join, game, maintenance: always }: Settings, commands: SavedCommand[], whitelist: Player[], banned: Ban[], operators: Player[], discordNames: Server["discordNames"], requests: JoinRequest[], links: JoinLink[], backups: Backup[], { publicUrl }: Config, ran: Ran | null = ranWith === null ? null : JSON.parse(ranWith)): Server => ({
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
  restartAfterCrash: restartAfterCrash === 1,
  nextTryAt,
  stopOnLowDisk: stopOnLowDisk === 1,
  restartNeeded: ran !== null && waits(ran, { game, version, memory, cpu }),
  maxPlayers: (ran?.game ?? game).maxPlayers,
  // What it uses is added in usage.ts.
  memory: { used: 0, limit: (ran ?? { memory }).memory, saved: memory },
  cpu: 0,
  ...playersOf({ state, online }),
  whitelist: shownPlayers(whitelist).map(({ shown }) => shown),
  banned,
  operators: shownPlayers(operators).map(({ shown }) => shown),
  requests,
  links: join.links ? links : null,
  joinNote: join.note,
  reports: null,
  discordBans: null,
  discordNames,
  backups,
  backingUp: false,
  restoring: null,
  restored: null,
  map: null,
  countdown: null,
  maintenance: maintenance === null ? null : { since: maintenance, always },
  commands,
  nextJob: null,
  mods: null,
});

const THERE = `SELECT id, name, type, version, memory, cpu, port, createdAt, state, stateSince, trouble, restartAfterCrash, nextTryAt, stopOnLowDisk, ranWith, online, ${SINCE} FROM servers WHERE removedAt IS NULL`;
type Known = Pick<Parts, "db" | "config" | "clock">;
function readServer({ db, config, clock }: Known, row: Row): Server {
  const whitelist = whitelistOf(db, row.id);
  const banned = bansOf(db, row.id, SHOWN_BANS);
  return serverOf(row, readSettings(db, row.id), commandsOf(db, row.id), whitelist, bannedOf(banned), operatorsOf(db, row.id), discordNamesOf(db, row.id, whitelist, banned), requestsOf(db, row.id), linksOf(db, row.id, clock()), backupsOf(db, row.id), config);
}
/** Every server that was not removed, the oldest first. */
export const allServers = (known: Known): Server[] => known.db.prepare<[], Row>(`${THERE} ORDER BY createdAt, rowid`).all().map((row) => readServer(known, row));

/** One of them, for an event about it. It has to be there. */
export const serverNow = (known: Known, id: string): Server => readServer(known, known.db.prepare<[string], Row>(`${THERE} AND id = ?`).get(id)!);
