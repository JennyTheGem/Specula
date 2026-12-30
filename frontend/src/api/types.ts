import type { Access, AccessChanges, Account, NewServer, OpenSession, ServerType, Session, SetupAccess, SetupInfo, SetupValues, SignedIn } from "../../../shared/contract.ts";
import type { Announce, Countdown, PlannedAction } from "../countdown";
import type { AlwaysJoin, Maintenance, MaintenancePlan } from "../maintenance";
import type { PlayHours } from "../playHours";
import type { CommandValues } from "../savedCommands";
import type { Job, NextJob, Skipped } from "../schedule";
import type { ActivityFilter, ActivityPage } from "./activity";
import type { DiscordBot, ServerDiscord } from "./discord";
import type { Game } from "./game";
import type { JoinPage } from "./joinPage";
import type { MapPage, PublicMap } from "./mapPage";
import type { Language } from "./pageTexts";
import type { Media, PageLook } from "./pageLook";
import type { PublicStatus, StatusPage } from "./statusPage";

export type { Access, AccessChanges, Account, NewServer, OpenSession, Role, ServerType, Session, SetupAccess, SetupInfo, SetupValues, SignedIn } from "../../../shared/contract.ts";
export type { JoinPage, MapPage, Media, PublicMap, PublicStatus, StatusPage };
export type { PageLook } from "./pageLook";

export type ServerState = "online" | "starting" | "stopping" | "offline" | "crashed";

export type Player = { name: string; joinedAt: number };
/** A kick or a ban that happened. The reason can be empty. until and lifted are for bans: lifted is null while it lasts, its by is null when the time ran out. */
export type PlayerMark = { action: "kick" | "ban"; at: number; by: string; reason: string; until?: number | null; lifted?: { at: number; by: string | null } | null };
/** One player on one server. Lengths of time in ms. */
export type PlayerInfo = {
  /** Spelled as in the game. */
  name: string;
  /** Null when it is not known. Missing without the right for players, unless their join request came from Discord and is open. */
  discord?: string | null;
  /** Null for someone who never joined. */
  played: {
    firstSeen: number;
    /** Now, for someone who is online. */
    lastSeen: number;
    playtime: number;
    visits: number;
    /** The last 14 days, today last. A day is YYYY-MM-DD in the time zone of the host. */
    days: { day: string; playtime: number }[];
    deaths: number;
    mobs: number;
    blocks: number;
    /** In blocks, a block is a metre. */
    distance: number;
  } | null;
  /** Since when they are on the whitelist and who put them there, null when they are not or nobody knows. link: they came by a direct invite link that this person made. Missing without the right for players, as marks. */
  listed?: { at: number; by: string; link?: true } | null;
  /** Newest first. */
  marks?: PlayerMark[];
};
/** Size in GB. */
export type Backup = { id: string; at: number; size: number; automatic: boolean };
/** until is when it ends by itself, null for forever. */
export type Ban = { player: string; until: number | null; reason: string; discord?: DiscordBan };
/** The ban in the Discord server that goes with one in the game, missing without one. waiting: the bot has not done it yet. failed: it cannot be done or Discord did not let the bot, the ban in the game counts anyway. */
export type DiscordBan = "waiting" | "done" | "failed";
/** Whom and where a question named. */
export type DiscordPerson = { name: string; server: string };
/** discord is null when it came from a link the team made: nobody has proven who they are. Several can carry the same name. */
export type JoinRequest = { id: string; name: string; discord: string | null; at: number; note?: string };
/** Someone wrote it with /report in Discord. player is who it is about, always the Minecraft name. discord: they picked this Discord person, whom discordNames ties to the player, null when they typed the name. by is the Discord name of who wrote it. Names and text come from strangers. */
export type Report = { id: string; player: string; discord: string | null; by: string; at: number; text: string };
/** An invite link the team made, without its address: that was there once. It leaves the list when it is ended, used up or over. by is the name of an account. direct: whoever uses it is on the whitelist at once, else they send a request. */
export type JoinLink = { id: string; by: string; at: number; until: number; uses: number; used: number; direct: boolean };
/** lasts is one of LINK_TIMES. isLinkPlan has the rules. */
export type LinkPlan = Pick<JoinLink, "uses" | "direct"> & { lasts: number };
/** A command for a button above the command line. */
export type SavedCommand = { id: string; name: string; command: string };

export type Server = {
  id: string;
  name: string;
  type: ServerType;
  version: string;
  address: string;
  /** #rrggbb, in place of everyone's own accent while this server is open. Null keeps theirs. */
  accent: string | null;
  state: ServerState;
  /** When it entered this state. */
  since: number;
  restartAfterCrash: boolean;
  /** True while a saved type, version, memory, cpu or Minecraft setting differs from what runs. Those stay as they run until it stops or starts, maxPlayers too. */
  restartNeeded: boolean;
  maxPlayers: number;
  /** In GB. */
  memory: { used: number; limit: number };
  /** Percent of the server's CPU cap. */
  cpu: number;
  online: Player[];
  whitelist: string[];
  banned: Ban[];
  requests: JoinRequest[];
  /** The open invite links, newest first. Null while ServerSettings.join.links is off. Always empty without the right for players. */
  links: JoinLink[] | null;
  /** Open ones, newest first. Null while /report does not work for the server and none is open, and always without the right for players. */
  reports: Report[] | null;
  /** The name of the Discord server where a ban can count too. Null while that is off or the bot cannot do it, and always without the right for players. */
  discordBans: string | null;
  /** Who joined through a Discord link. Stays when they leave the whitelist. */
  discordNames: { player: string; discord: string }[];
  /** Newest first. */
  backups: Backup[];
  /** From the start of a backup until it is written or has failed. Always false without the right to manage. */
  backingUp: boolean;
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
};

/** Only admins load and change them. One key per section of the page. */
export type ServerSettings = Game & {
  /** memory in GB, cpu in cores or null for no limit. The address is what players type. */
  general: Pick<Server, "name" | "accent" | "address" | "type" | "version" | "restartAfterCrash"> & { memory: number; cpu: number | null };
  /** Counts at once, also while maintenance is on. Both are on until someone saves something else. */
  maintenance: AlwaysJoin;
  /** After a new backup only the newest this many stay. backupsAfter has the rule, one by hand spares the old ones, so one more can stay. */
  backups: { keep: number };
  /** Jobs run in the time zone of the host. The countdown starts early enough for the job to be on time. Skipped has the jobs whose last run did not happen, only the backend writes it. */
  schedule: { jobs: Job[]; skipped: Skipped[] };
  /** What the chat says in a countdown. A running one keeps what it started with. */
  announce: Announce;
  /** The look and texts of the page a sign-up link leads to. Its background is null or one that was uploaded for it. A replaced file is deleted. */
  join: JoinPage;
  /** The page anyone can open. Its background as for join. */
  status: StatusPage;
  /** The map on its own page. Whoever can see the server can always open it. */
  map: MapPage;
  /** A guild can only be picked while the bot is in it. */
  discord: ServerDiscord;
};
/** Only the fields that change. */
export type SettingsChanges = { [Section in keyof ServerSettings]?: Partial<ServerSettings[Section]> };

export type LogLine = { level: "debug" | "info" | "warn" | "error"; message: string; time: string; source: string };

export type ServerEvent =
  | { type: "server"; server: Server }
  | { type: "log"; serverId: string; lines: LogLine[] }
  | { type: "removed"; serverId: string }
  /** Its settings changed, load them again. Admins only. */
  | { type: "settings"; serverId: string }
  /** Where this account is signed in changed, load it again. */
  | { type: "sessions" }
  /** The activity log has a new entry, load its newest again. Admins only. */
  | { type: "activity" }
  /** The Discord bot changed: its state, its token, where it is or which servers belong there. Load it again. Admins only. */
  | { type: "discord" }
  /** This account is the owner now, the last owner became an admin. Sessions go on. Also sent at the start, so a reconnect never misses it. Admins only. */
  | { type: "owner"; id: string }
  /** An account was added, changed or removed, load them again. Admins only. */
  | { type: "accounts" }
  /** Account.ownPassword of this account, to nobody else. Also sent at the start, so a reconnect never misses it. */
  | { type: "password"; own: boolean }
  /** The Minecraft name of this account changed. Also sent at the start, as owner. Admins only. */
  | { type: "minecraftName"; name: string | null }
  /** This session is over: ended on another device, by a new password or by an admin. The last one. Also what a reconnect finds. */
  | { type: "ended" }
  /** Everything there was at the start has been sent. */
  | { type: "ready" }
  /** No live data comes, at the start or later. The last one: nothing more until the page connects again, then everything and ready. */
  | { type: "lost" };

/** The public pages of a server that can have a background. */
export type PublicPageName = "join" | "status";

/** What a sign-up link from Discord or an invite link of the team leads to. discord is null for one of the team, only that can be direct. An unknown link counts as expired, as one that was ended. expiresIn is in ms, so a wrong clock on the player's side does not matter. The background comes without its file name. */
export type Invite = { status: "open"; server: string; accent: string | null; discord: string | null; direct: boolean; expiresIn: number; page: Omit<JoinPage, "links"> } | { status: "expired" | "used" };

/** What became of someone who used an invite link. sent is the server's own text for after sending. The address comes only once they are in. */
export type JoinAnswer = { server: string; accent: string | null; look: PageLook; player: string } & ({ status: "waiting"; sent: Record<Language, string> } | { status: "declined" } | { status: "accepted"; address: string; maintenance: boolean });

/** Everything the pages need from the backend. sample.ts fills it until the real one exists. A call without the right for it fails, see access.ts. One that says "Asks" fails with a ConfirmError when the password was typed more than 10 minutes ago. While Account.ownPassword is false every call that needs an account fails with a MustChangePasswordError, except session, changePassword and signOut. */
export type Api = {
  session(): Promise<Session>;
  /** Null when the name or password is wrong. */
  signIn(name: string, password: string): Promise<SignedIn | null>;
  /** The signed-in account's own password. Returns the new confirmedFor, or null when it is wrong. Wrong tries count in this session, apart from those of signIn, and 20 in a row end it. */
  confirmPassword(password: string): Promise<number | null>;
  signOut(): Promise<void>;
  /** These four work for everyone, and only on the own account. This session comes first, then the last used one. */
  sessions(): Promise<OpenSession[]>;
  /** Fails for an id that is not there, and for this session: that one ends with signOut. */
  endSession(id: string): Promise<void>;
  endOtherSessions(): Promise<void>;
  /** Ends all other sessions, and the password is the person's own from then on. Fails with a SamePasswordError when it is the current one again. Returns the new confirmedFor, or null when the current password is wrong, which counts in this session as for confirmPassword. */
  changePassword(current: string, next: string): Promise<number | null>;
  /** The own Minecraft name, null removes it. Admins only, who loses that role loses the name. False when another account has it, ignoring case. isPlayerName has the rule. */
  setMinecraftName(name: string | null): Promise<boolean>;
  /** These two and finishSetup fail once there is an admin. */
  setupAccess(): Promise<SetupAccess>;
  /** The one-time code from the backend's log, in any case, with or without spaces and dashes. After five wrong ones from this address none from it counts until the wait is over. */
  sendSetupCode(code: string): Promise<SetupAccess>;
  /** For the setup, once its code was accepted, and for the form that adds a server. */
  setupInfo(): Promise<SetupInfo>;
  /** Creates the owner and the first server, with one daily backup planned. Fails without an accepted code, and uses it up. */
  finishSetup(values: SetupValues): Promise<SignedIn>;
  accounts(): Promise<Account[]>;
  /** The name is unique, ignoring case, and stays. isUserName and isPassword have the rules, for the first admin too. Always asks. */
  addAccount(values: Access & { name: string; password: string }): Promise<void>;
  /** These two never work on your own account or the owner's. They end its sessions and live data, a change of nothing does nothing. A change sends only what changes, on servers that are gone it changes nothing. It asks when it sets a password, gives a role on a server or raises it (isRaise), and for everything about someone who is an admin before or after it. Taking or lowering a role does not ask. Removing asks when it is an admin. */
  changeAccount(id: string, values: AccessChanges & { password?: string }): Promise<void>;
  removeAccount(id: string): Promise<void>;
  /** Makes an admin the owner and the owner an admin, in one step. Only the owner can. Fails with a NotOwnPasswordError when someone else set the admin's password, whatever password came with it. Needs the owner's password every time, also when it was typed just now. Returns the new confirmedFor, or null when it is wrong, which counts in this session as for confirmPassword. */
  handOver(id: string, password: string): Promise<number | null>;
  /** Who did what, newest first, 50 at a time: before is the id of the oldest one there is. Admins only. Nothing in it can be changed or removed. */
  activity(filter: ActivityFilter, before?: string): Promise<ActivityPage>;
  /** The one bot of the install, null without a token. Admins only, as the next two. */
  discord(): Promise<DiscordBot | null>;
  /** The bot starts with it. The token never comes back from here. Asks when it replaces one. */
  setDiscordToken(token: string): Promise<void>;
  /** The bot goes offline. What the servers have set for it stays. Asks. */
  removeDiscordToken(): Promise<void>;
  /** The address of a player's face, or null to draw one. It can answer 404. */
  face(name: string): string | null;
  /** Sends every server the account may see and its log once, then ready, then each change. What it may not see is left out. While Account.ownPassword is false only `password` comes, and nothing after it. Returns the way to stop. */
  connect(onEvent: (event: ServerEvent) => void): () => void;
  /** The new server is stopped. */
  addServer(values: NewServer): Promise<void>;
  /** Only a stopped server with no backup running. Its world and backups stay on disk. Asks. */
  removeServer(id: string): Promise<void>;
  /** These three settle once the server got there. */
  start(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  restart(id: string): Promise<void>;
  /** Does it after a countdown the players read in the chat. 1 second to 30 minutes. Fails while there is one, or when the server does not run. Ends without a word when the server stops before. */
  plan(id: string, action: PlannedAction, inSeconds: number, message: string): Promise<void>;
  /** Players are told. */
  cancelPlan(id: string): Promise<void>;
  /** For the preview of a countdown. */
  announce(id: string): Promise<Announce>;
  setRestartAfterCrash(id: string, on: boolean): Promise<void>;
  /** Who can join during maintenance and what everyone else reads, also while it is off. */
  maintenance(id: string): Promise<Maintenance>;
  /** What is left out stays as it was saved. kick throws out whoever is online and may not join, they read the message. When it is on already it only changes that. */
  startMaintenance(id: string, changes: Partial<MaintenancePlan>, kick: boolean): Promise<void>;
  endMaintenance(id: string): Promise<void>;
  settings(id: string): Promise<ServerSettings>;
  /** Checks every field again, saves all of them or none, and returns what is saved now. Asks when it keeps fewer backups than before, or has a planned backup that is new or runs at other times. */
  saveSettings(id: string, changes: SettingsChanges): Promise<ServerSettings>;
  command(id: string, text: string): Promise<void>;
  /** With an id it changes that one, else it is new. commandProblem has the limits. */
  saveCommand(id: string, values: CommandValues): Promise<void>;
  removeCommand(id: string, commandId: string): Promise<void>;
  /** Names compare without case. Null when nobody by that name was there, asked to join or was reported. Without the right for players that is also the answer for everyone who is not online and has no open request. */
  player(id: string, name: string): Promise<PlayerInfo | null>;
  /** For the chart of when people play. Needs the right for players. */
  playHours(id: string): Promise<PlayHours>;
  /** The reason of these two can be empty. It becomes one line of at most 200 characters, which the thrown out player reads. */
  kick(id: string, player: string, reason: string): Promise<void>;
  /** lasts is one of BAN_TIMES, left out or null is forever, which also takes them off the whitelist. Banning someone again replaces the ban, forever twice changes nothing. Closes the open requests of that name and of the Discord person behind it. inDiscord: also bans the person discordNames has for the player, for as long. It is what the question named and only a check: when that is not who and where any more, only the ban in the game counts and Ban.discord is failed. Answers before the bot did it. Banning again without it leaves the one in Discord. */
  ban(id: string, player: string, reason: string, lasts?: number | null, inDiscord?: DiscordPerson | null): Promise<void>;
  /** Also lifts the ban in Discord that came with it, once the bot can, unless a ban on another server still needs it. */
  unban(id: string, player: string): Promise<void>;
  /** Closes the open requests of that name. */
  allow(id: string, player: string): Promise<void>;
  disallow(id: string, player: string): Promise<void>;
  /** A running server stops for it and starts again. Settles once the backup is written. */
  createBackup(id: string): Promise<void>;
  /** Asks. */
  deleteBackup(id: string, backupId: string): Promise<void>;
  /** An address that downloads the backup, once and soon. Asks. */
  backupLink(id: string, backupId: string): Promise<string>;
  /** Accepting closes every open request of that name, declining only this one. */
  answerRequest(id: string, requestId: string, accept: boolean): Promise<void>;
  /** Needs the right for players. Deletes it, nothing is told to who wrote it. A kick or a ban closes none. */
  closeReport(id: string, reportId: string): Promise<void>;
  /** Needs the right for players, as the next. The address comes only this once. At most MAX_LINKS can be open. All links of someone end when they lose that right on the server, and on every server when someone else sets their password. Both fail while links are off: then every link counts as expired, and works again afterwards if its time is not over. */
  makeLink(id: string, plan: LinkPlan): Promise<{ id: string; address: string }>;
  /** Does nothing for one that is over already. */
  endLink(id: string, linkId: string): Promise<void>;
  /** Fails on anything but a picture, GIF or video, and on a big one. It counts once the page is saved with it. */
  uploadBackground(id: string, page: PublicPageName, file: File): Promise<Media>;
  /** Needs no session. Null for a page that is off, exactly as for a server that is not there. */
  status(id: string): Promise<PublicStatus | null>;
  /** For everyone who can see the server, with the players on it. For the rest as status, also while Account.ownPassword is false. */
  map(id: string): Promise<PublicMap | null>;
  /** These three need no session, the token is the key. Looking at an invite does not use it up. One from Discord counts as expired while /whitelist is off for its server, and once that moved to another Discord server. The note is text, cut to MAX_NOTE characters. */
  invite(token: string): Promise<Invite>;
  /** refused: a ban lasts for the name or for the Discord person behind it. later: too many requests are open. The link stays good then, as after listed. An invite link gives back the token for joinAnswer when it worked, Discord people hear from the bot. */
  requestJoin(token: string, name: string, note: string): Promise<"sent" | "listed" | "refused" | "later" | "expired" | "used" | { answer: string }>;
  /** Null for an unknown token, 30 days after the request, and for an accepted player who is not on the whitelist any more or banned. A ban declines an open request. */
  joinAnswer(token: string): Promise<JoinAnswer | null>;
};
