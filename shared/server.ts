// A server and the live data about it, for the pages and the backend.
import type { PlannedAction } from "./activity.ts";
import type { ServerType } from "./contract.ts";
import type { ModFile } from "./mods.ts";

/** The message is the admin's own line, empty when there is none. */
export type Countdown = { action: PlannedAction; until: number; message: string };
/** Who gets in without being picked: the operators of the Minecraft server, and the overall admins of Specula by the Minecraft name in their account. */
export type AlwaysJoin = { operators: boolean; admins: boolean };
export type JobAction = "backup" | "restart";
export type NextJob = { action: JobAction; at: number; timeZone: string };

export type ServerState = "online" | "starting" | "stopping" | "offline" | "crashed";
/** What went wrong at the last start, stop or restart. unclean: it ended, but not with exit code 0, so its last minutes may be missing. notStopped: Docker did not end it, so it still runs.
 * outOfMemory: the system ended it, since it used all of its memory. That one stays while Specula starts it again, unless it has more memory then.
 * The others are why it did not start. portTaken: another program has its port. noPort: SERVER_PORTS has none for it. noDocker: Docker does not answer. failed: anything else, the log of Specula says it. */
export type Trouble = "unclean" | "notStopped" | "outOfMemory" | "portTaken" | "noPort" | "noDocker" | "failed";

export type Player = { name: string; joinedAt: number };
/** Size in GB. ran: Server.world as it was then, which is not always what was saved. Null when nobody knows. */
export type Backup = { id: string; at: number; size: number; automatic: boolean; ran: Pick<Server, "type" | "version"> | null };
/** until is when it ends by itself, null for forever. */
export type Ban = { player: string; until: number | null; reason: string; discord?: DiscordBan };
/** The ban in the Discord server that goes with one in the game, missing without one. waiting: the bot has not done it yet. failed: it cannot be done or Discord did not let the bot, the ban in the game counts anyway. */
export type DiscordBan = "waiting" | "done" | "failed";
/** discord is null when it came from a link the team made: nobody has proven who they are. Several can carry the same name. */
export type JoinRequest = { id: string; name: string; discord: string | null; at: number; note?: string };
/** Someone wrote it with /report in Discord. player is who it is about, always the Minecraft name. discord: they picked this Discord person, whom discordNames ties to the player, null when they typed the name. by is the Discord name of who wrote it. from page: written on the report page, then by is only a Minecraft name someone typed, never to be shown as proven, and discord is null. Names and text come from strangers. */
export type Report = { id: string; from: "discord" | "page"; player: string; discord: string | null; by: string; at: number; text: string };
/** Whether someone who asks to join is asked for a note, and whether they have to write one. */
export type JoinNote = "off" | "optional" | "required";
/** An invite link the team made, without its address: that was there once. name is what the team calls it, empty without one, and never goes to a player or into the log. It leaves the list when it is ended, used up or over. until is null for one that works until someone ends it, uses for one without a limit of players. One without an end never has a limit. by is the name of an account. direct: whoever uses it is on the whitelist at once, else they send a request. note is the link's own and stays when the server's changes, always off for a direct one. */
export type JoinLink = { id: string; name: string; by: string; at: number; until: number | null; uses: number | null; used: number; direct: boolean; note: JoinNote };
/** A command for a button above the command line. */
export type SavedCommand = { id: string; name: string; command: string };

export type Server = {
  id: string;
  name: string;
  type: ServerType;
  version: string;
  /** What its world ran on last, for versionChange. After a change on a stopped server or a restored backup that is something else than type and version until the next start. Null when it never ran, unknown after a restored backup without `ran`. */
  world: Pick<Server, "type" | "version"> | "unknown" | null;
  address: string;
  /** #rrggbb, in place of everyone's own accent while this server is open. Null keeps theirs. */
  accent: string | null;
  /** The address of Minecraft's server icon as it is saved, also before the restart. Null for none. It is short, since the live data sends it again and again, and holds a hash of the picture: a new one has a new address, so it can be cached. Only the sample puts the picture itself here. */
  icon: string | null;
  state: ServerState;
  /** When it entered this state. */
  since: number;
  /** Until someone starts, stops or restarts it again, null when all went well. */
  trouble: Trouble | null;
  restartAfterCrash: boolean;
  /** When it starts again by itself after a crash, null when it does not. */
  nextTryAt: number | null;
  /** Whether it stops when the disk is nearly full. When it is full all stop, whatever stands here. Always true without the right to manage. */
  stopOnLowDisk: boolean;
  /** True while a saved type, version, memory, cpu or Minecraft setting differs from what runs. Those stay as they run until it stops or starts, maxPlayers too. */
  restartNeeded: boolean;
  maxPlayers: number;
  /** In GB. limit is what it runs with, saved what it gets at its next start: the two are the same while it is off. */
  memory: { used: number; limit: number; saved: number };
  /** Percent of the server's CPU cap. */
  cpu: number;
  online: Player[];
  /** False while nobody knows who plays, online is empty then: it is starting, or runs and has not said so yet. */
  onlineKnown: boolean;
  whitelist: string[];
  banned: Ban[];
  /** Who is an operator in the game, whatever they are in Specula: Minecraft's own list, also while the server is off. Always empty without the right to manage. */
  operators: string[];
  requests: JoinRequest[];
  /** The open invite links, newest first. Null while ServerSettings.join.links is off. Always empty without the right for players. */
  links: JoinLink[] | null;
  /** ServerSettings.join.note, what the form for a new link starts with. Always null without the right for players. */
  joinNote: JoinNote | null;
  /** Open ones, newest first. Null while neither /report nor the report page works for the server and none is open, and always without the right for players. */
  reports: Report[] | null;
  /** The name of the Discord server where a ban can count too. Null while that is off or the bot cannot do it, and always without the right for players. */
  discordBans: string | null;
  /** Who joined through a Discord link. Stays when they leave the whitelist, until an overall admin has them forgotten. */
  discordNames: { player: string; discord: string }[];
  /** Newest first. */
  backups: Backup[];
  /** From the start of a backup until it is written or has failed. Always false without the right to manage. */
  backingUp: boolean;
  /** The backup that is being restored, until it is done or has failed. Always null without the right to manage, as the next. */
  restoring: Pick<Backup, "id" | "at"> | null;
  /** How the last restore ended, `of` is when its backup was made. When it worked, the replaced world is kept as long as this is here: until the next backup or restore is done. */
  restored: { of: number; worked: boolean } | null;
  /** The live map page, shown in a frame. Null while there is none. */
  map: string | null;
  /** One at a time, only on a running server. Everyone who sees the server sees it. */
  countdown: Countdown | null;
  /** Since when only some can join, and which groups do without being picked. In any state, and a restart does not end it. Everyone who sees the server sees it. */
  maintenance: { since: number; always: AlwaysJoin } | null;
  /** Shared by everyone with the console. Always empty without the right to manage. */
  commands: SavedCommand[];
  /** The first of the planned jobs. Always null without the right to manage. */
  nextJob: NextJob | null;
  /** The .jar files in its folder for mods or plugins, by name. Null for a type that loads none, and always without the right to manage. */
  mods: ModFile[] | null;
};

/** How much room the disk with all data has. low: admins are told. stop: too little for a server to run on. full: nearly nothing can be written. */
export type DiskLevel = "fine" | "low" | "stop" | "full";

/** The disk with all data, in bytes. servers: what the folder of each one and its backups take, only of those that were counted already. */
export type DiskSpace = { level: DiskLevel; free: number; servers: { id: string; world: number; backups: number }[] };

export type LogLine = { level: "debug" | "info" | "warn" | "error"; message: string; time: string; source: string };

/** Why Specula could not copy its own database. full: no room on the disk, 2 GB have to stay free. folder: it may not write there. broken: the database is damaged. */
export type CopyProblem = "full" | "folder" | "broken" | "unknown";

export type ServerEvent =
  | { type: "server"; server: Server }
  | { type: "log"; serverId: string; lines: LogLine[] }
  | { type: "removed"; serverId: string }
  /** What a running server uses right now: Server.memory.used and Server.cpu, every few seconds when they changed. */
  | { type: "usage"; serverId: string; memory: number; cpu: number }
  /** Its settings changed, load them again. Only for who manages it. */
  | { type: "settings"; serverId: string }
  /** Where this account is signed in changed, load it again. */
  | { type: "sessions" }
  /** The activity log has a new entry, load its newest again. Overall admins only. */
  | { type: "activity" }
  /** A switch for calls to others changed, load them again. Overall admins only. */
  | { type: "calls" }
  /** Whether players get the face of their skin. Also sent at the start, for everyone. */
  | { type: "skins"; on: boolean }
  /** The Discord bot changed: its state, its token, where it is or which servers belong there. Load it again. For everyone who manages a server, each gets their own answer. */
  | { type: "discord" }
  /** This account is the main owner now, the last one became another owner. Sessions go on. Also sent at the start, so a reconnect never misses it. Overall admins only. */
  | { type: "owner"; id: string }
  /** Specula could not copy its own database, null once a copy worked. Sent at the start while there is a problem. Overall admins only. */
  | { type: "ownCopy"; problem: CopyProblem | null }
  /** At the start, with every change while there is little room, and once the sizes were counted. Overall admins only. */
  | { type: "disk"; disk: DiskSpace }
  /** An account was added, changed or removed, load them again. Overall admins only. */
  | { type: "accounts" }
  /** Account.ownPassword of this account, to nobody else. Also sent at the start, so a reconnect never misses it. */
  | { type: "password"; own: boolean }
  /** The Minecraft name of this account changed. Also sent at the start, as owner. Overall admins only. */
  | { type: "minecraftName"; name: string | null }
  /** This session is over: ended on another device, by a new password, by turning two-factor on or by an admin. The last one. Also what a reconnect finds. */
  | { type: "ended" }
  /** Everything there was at the start has been sent. */
  | { type: "ready" }
  /** No live data comes, at the start or later. The last one: nothing more until the page connects again, then everything and ready. */
  | { type: "lost" };
