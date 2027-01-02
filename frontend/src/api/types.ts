import type { Calls } from "../../../shared/calls.ts";
import type { Access, AccessChanges, Account, CodeNeeded, NewServer, OpenSession, Session, SetupAccess, SetupInfo, SetupValues, SignedIn } from "../../../shared/contract.ts";
import type { LinkPlan, MadeInvite } from "../../../shared/joinLinks.ts";
import type { JoinAnswer } from "../../../shared/joinPage.ts";
import type { FormAnswer } from "../../../shared/joinRequests.ts";
import type { Server, ServerEvent } from "../../../shared/server.ts";
import type { Announce, PlannedAction } from "../countdown";
import type { AlwaysJoin, Maintenance, MaintenancePlan } from "../maintenance";
import type { PlayHours } from "../playHours";
import type { CommandValues } from "../savedCommands";
import type { Job, Skipped } from "../schedule";
import type { ActivityFilter, ActivityPage } from "./activity";
import type { DiscordBot, ServerDiscord } from "./discord";
import type { Game } from "./game";
import type { Invite, JoinPage } from "./joinPage";
import type { MapPage, PublicMap } from "./mapPage";
import type { Media } from "./pageLook";
import type { PublicReportPage, ReportPage, TypedReport } from "./reportPage";
import type { PublicStatus, StatusPage } from "./statusPage";

export type { Call, Calls } from "../../../shared/calls.ts";
export type { Access, AccessChanges, Account, CodeNeeded, NewServer, OpenSession, Role, ServerType, Session, SetupAccess, SetupInfo, SetupValues, SignedIn } from "../../../shared/contract.ts";
export type { LinkPlan, MadeInvite } from "../../../shared/joinLinks.ts";
export type { JoinAnswer } from "../../../shared/joinPage.ts";
export type { Backup, Ban, CopyProblem, DiscordBan, DiskSpace, JoinLink, JoinNote, JoinRequest, LogLine, Player, Report, SavedCommand, Server, ServerEvent, ServerState } from "../../../shared/server.ts";
export type { Invite, JoinPage, MapPage, Media, PublicMap, PublicStatus, StatusPage };
export type { PageLook } from "./pageLook";
export type { PublicReportPage, ReportPage, TypedReport } from "./reportPage";

/** What answers a question for the password. code: 6 digits or a recovery code when Account.twoFactor is set, else null. Never left out, so no caller forgets it. */
export type Typed = { password: string; code: string | null };
/** clockOff: how many ms the clocks of this device and of the backend differ. */
export type WrongCode = { status: "wrong"; clockOff: number };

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
  /** forgetPlayer finds nothing: at most a running ban is kept about them, on any server. Someone who is only an operator has it too. Only overall admins get it, it tells of other servers. */
  onlyBan?: true;
};
/** Whom and where a question named. */
export type DiscordPerson = { name: string; server: string };
/** Only who manages the server loads and changes them. One key per section of the page. */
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
  /** The page where anyone can report a player. */
  report: ReportPage;
  /** A guild can only be picked while the bot is in it. */
  discord: ServerDiscord;
};
/** Only the fields that change. */
export type SettingsChanges = { [Section in keyof ServerSettings]?: Partial<ServerSettings[Section]> };

/** The public pages of a server that can have a background. */
export type PublicPageName = "join" | "status";

/** Everything the pages need from the backend: real.ts asks it, sample.ts plays it. A call without the right for it fails, see access.ts, and how a call can fail is in confirm.ts. One that says "Asks" fails with a ConfirmError when the password was typed more than 10 minutes ago. While Account.ownPassword is false every call that needs an account fails with a MustChangePasswordError, except session, changePassword and signOut. */
export type Api = {
  session(): Promise<Session>;
  /** Null when the name or password is wrong. With two-factor on nobody is signed in yet, signInCode is next. */
  signIn(name: string, password: string): Promise<SignedIn | CodeNeeded | null>;
  /** The second step, after the right password in this browser: 6 digits from the app or a recovery code, each works once. Fails with `expired` when the password has to be typed again: after 5 minutes, 5 wrong codes, a new password, or once it was used in another tab. Wrong digits count apart from wrong passwords, a recovery code never has to wait. */
  signInCode(code: string): Promise<SignedIn | WrongCode>;
  /** The signed-in account's own password. With two-factor on every question for it needs a code too, in the same call: null does not say which one was wrong, and a code is used up once both were right. Wrong tries of any kind hold up the next one in this session, and wrong digits hold up the next digits for longer. account, here and below: the id of whom the form was opened for, kept from then on. With someone else signed in by now it fails with otherAccount, before the password counts for anything. Returns the new confirmedFor, or null when it is wrong. Wrong tries count in this session, apart from those of signIn, and 20 in a row end it. */
  confirmPassword(account: string, typed: Typed): Promise<number | null>;
  signOut(): Promise<void>;
  /** These four work for everyone, and only on the own account. This session comes first, then the last used one. */
  sessions(): Promise<OpenSession[]>;
  /** Fails for an id that is not there, and for this session: that one ends with signOut. */
  endSession(id: string): Promise<void>;
  endOtherSessions(): Promise<void>;
  /** Ends all other sessions, and the password is the person's own from then on. Fails with a SamePasswordError when it is the current one again. Returns the new confirmedFor, or null when the current password is wrong, which counts in this session as for confirmPassword. */
  changePassword(account: string, current: Typed, next: string): Promise<number | null>;
  /** The own Minecraft name, null removes it. Overall admins only, who loses that role loses the name. False when another account has it, ignoring case. isPlayerName has the rule. */
  setMinecraftName(name: string | null): Promise<boolean>;
  /** These two and finishSetup fail once there is an admin. */
  setupAccess(): Promise<SetupAccess>;
  /** The one-time code from the backend's log, in any case, with or without spaces and dashes. After five wrong ones from this address none from it counts until the wait is over. */
  sendSetupCode(code: string): Promise<SetupAccess>;
  /** For the setup, once its code was accepted. Afterwards for everyone who manages the install or a server, whose settings need the types, the versions and the time zone. */
  setupInfo(): Promise<SetupInfo>;
  /** Creates the main owner and the first server, with one daily backup planned. Fails without an accepted code, and uses it up. */
  finishSetup(values: SetupValues): Promise<SignedIn>;
  /** Overall admins only, as the next three. */
  accounts(): Promise<Account[]>;
  /** The name is unique, ignoring case, and stays. isUserName and isPassword have the rules, for the first admin too. Always asks. */
  addAccount(values: Access & { name: string; password: string }): Promise<void>;
  /** These two never work on your own account or the main owner's, and on another owner's only for the main owner (mayChange in shared/access.ts). An owner stays an overall admin: admin false fails for one, takeOwner comes first. They end its sessions and live data, a change of nothing does nothing. A change sends only what changes, on servers that are gone it changes nothing. It asks when it sets a password, gives a role on a server or raises it (isRaise), and for everything about someone who is an overall admin before or after it. Taking or lowering a role on a server does not ask, also that of an admin there. Removing asks when it is an overall admin. */
  changeAccount(id: string, values: AccessChanges & { password?: string }): Promise<void>;
  removeAccount(id: string): Promise<void>;
  /** Makes an overall admin or another owner the main owner, and the main owner another owner, in one step. Only the main owner can. Fails with a NotOwnPasswordError when someone else set that person's password, whatever password came with it. Needs the main owner's password every time, also when it was typed just now. Returns the new confirmedFor, or null when it is wrong, which counts in this session as for confirmPassword. */
  handOver(id: string, typed: Typed): Promise<number | null>;
  /** Makes an overall admin another owner (Account.coOwner). Who can do it, to whom, how it fails and what it returns is as for handOver. Ends their sessions and live data, on someone who is one already it changes nothing. */
  giveOwner(id: string, typed: Typed): Promise<number | null>;
  /** Takes that away, they stay an overall admin. As giveOwner, but it does not matter who set their password. */
  takeOwner(id: string, typed: Typed): Promise<number | null>;
  /** Gives up being another owner, and stays an overall admin. Never for the main owner, who hands over. Password and answer as for handOver. This session goes on, the others of the account end. No event tells the pages of this session: call giveUpOwner in store.ts, which asks again for all of them. */
  giveUpOwner(account: string, typed: Typed): Promise<number | null>;
  /** Who did what, newest first, 50 at a time: before is the id of the oldest one there is. Overall admins only. Nothing in it can be changed or removed. */
  activity(filter: ActivityFilter, before?: string): Promise<ActivityPage>;
  /** Which calls to others are allowed, for the whole install. Overall admins only, as the next. */
  calls(): Promise<Calls>;
  /** Only what changes. Returns all of them as they are then. */
  saveCalls(changes: Partial<Calls>): Promise<Calls>;
  /** The one bot of the install, null without a token. For everyone who manages a server, with what botFor in shared/visible.ts leaves of it. The next two are only for the main owner, the route access for them is "owner". */
  discord(): Promise<DiscordBot | null>;
  /** The bot starts with it. Only the main owner. The token never comes back from here, for nobody. Asks when it replaces one. */
  setDiscordToken(token: string): Promise<void>;
  /** The bot goes offline. Only the main owner. What the servers have set for it stays. Asks. */
  removeDiscordToken(): Promise<void>;
  /** The address of a player's face, or null to draw one. It can answer 404. */
  face(name: string): string | null;
  /** Sends every server the account may see and its log once, then ready, then each change. What it may not see is left out. While Account.ownPassword is false only `password` comes, and nothing after it. Returns the way to stop. */
  connect(onEvent: (event: ServerEvent) => void): () => void;
  /** The new server is stopped. Overall admins only. Fails with `taken` for a name another server has, and with `portsFull` when every port of the install has a server. */
  addServer(values: NewServer): Promise<void>;
  /** Only a stopped server with no backup or restore running. Its world and backups stay on disk. Needs the right to manage without a server: its own admins cannot. Asks. Fails with `running`, with `busy` while something else happens to it, and with `noDocker` when nobody can tell whether it runs. */
  removeServer(id: string): Promise<void>;
  /** These three settle once the server got there. A start fails with a TooOldError while the version is older than Server.world: a restore can end like that, also one that failed. */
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
  /** Who can join during maintenance and what kicked players read, also while it is off. */
  maintenance(id: string): Promise<Maintenance>;
  /** What is left out stays as it was saved. kick throws out whoever is online and may not join, they read the message. When it is on already it only changes that. Fails with noSuchPlayer, player says who, and with wait or mojangDown: then nothing is saved. Both fail with busy, noLine or notTaken: then all is as before. */
  startMaintenance(id: string, changes: Partial<MaintenancePlan>, kick: boolean): Promise<void>;
  endMaintenance(id: string): Promise<void>;
  /** A section the backend does not have yet is missing, and general has only memory and cpu so far. ServerSettings.tsx says so in their place. */
  settings(id: string): Promise<ServerSettings>;
  /** Checks every field again, saves all of them or none, and returns what is saved now. Fails with `taken` when another server has the name, also one this account does not see. Type and version have to be a pair of SetupInfo, and the version never older than the one the world ran on (versionChange in shared/minecraftVersions.ts). Memory and cpu are for overall admins, maySave in shared/access.ts refuses the whole save. So are another Discord server and switching on bans in it (discord.ban), see mayTie and mayBanThere in shared/visible.ts. Another Discord server, or none, switches bans off when the changes do not switch them on for it. Asks when it keeps fewer backups than before, or has a planned backup that is new or runs at other times. */
  saveSettings(id: string, changes: SettingsChanges): Promise<ServerSettings>;
  /** Tidied by tidyCommand. lineProblem has the limits. */
  command(id: string, text: string): Promise<void>;
  /** With an id it changes that one, else it is new. commandProblem has the limits. */
  saveCommand(id: string, values: CommandValues): Promise<void>;
  removeCommand(id: string, commandId: string): Promise<void>;
  /** Names compare without case. Null when nobody by that name was there, asked to join or was reported. Whose Discord name is still kept has a page too, for whoever manages this server its operators, and for overall admins everyone else forgetPlayer would find on it. Without the right for players that is also the answer for everyone who is not online and has no open request. */
  player(id: string, name: string): Promise<PlayerInfo | null>;
  /** Deletes what Specula keeps about them on all servers: whitelist entry, Discord name, visits, past kicks and bans, open requests, reports about them, those they wrote in Discord and those with their name from the report page, their place among the picked players of maintenance and the pages of their answers. A running ban stays until it ends, with its ban in Discord, so do the activity log and an admin's own Minecraft name. Needs the right to manage without a server, since it is about all of them. Fails while they play on any server, and with `unknown` for a name nobody knows. Asks. */
  forgetPlayer(name: string): Promise<void>;
  /** For the chart of when people play. Needs the right for players. */
  playHours(id: string): Promise<PlayHours>;
  /** The reason of these two can be empty. It becomes one line of at most 200 characters, which the thrown out player reads. Both, unban and answerRequest fail with busy, noLine or notTaken as allow does, and then all is as before. A kick fails with offline when the player is not there any more, and with noAnswer when they can be out or not. */
  kick(id: string, player: string, reason: string): Promise<void>;
  /** lasts is one of BAN_TIMES, left out or null is forever, which also takes them off the whitelist. Banning someone again replaces the ban, forever twice changes nothing. Closes the open requests of that name and of the Discord person behind it. inDiscord: also bans the person discordNames has for the player, for as long. It is what the question named and only a check: when that is not who and where any more, only the ban in the game counts and Ban.discord is failed. Answers before the bot did it. Banning again without it leaves the one in Discord. */
  ban(id: string, player: string, reason: string, lasts?: number | null, inDiscord?: DiscordPerson | null): Promise<void>;
  /** Also lifts the ban in Discord that came with it, once the bot can, unless a ban on another server still needs it. */
  unban(id: string, player: string): Promise<void>;
  /** Closes the open requests of that name. Both settle once the server has the new list, or once it is saved while it is off or starts. Fails with banned while a ban lasts for the name, with noSuchPlayer, wait or mojangDown when Mojang gives no player, and both with busy, noLine or notTaken: then the list is as before. back: the one who was just taken off under this name, also when Mojang knows someone else by it today. Fails with unknown when that is too long ago. */
  allow(id: string, player: string, back?: boolean): Promise<void>;
  /** player as in Server.whitelist. */
  disallow(id: string, player: string): Promise<void>;
  /** Takes operator in the game away, also from the last one. Needs the right to manage. Someone who is none changes nothing. Fails with busy while the server starts, stops or gets a backup back, with noLine, and with notTaken when the server did not do it or its ops.json cannot be read. Nothing here makes someone an operator, that is /op in the console. */
  deop(id: string, player: string): Promise<void>;
  /** Asks. The page sends nothing that shared/mods.ts refuses, the backend asks it again and counts the bytes itself. replace: false fails when a file with this name is there, ignoring case, true takes its place and keeps it switched off. onProgress from 0 to 1. Can go in parts: account, right, server, type and name count again with each, and nothing lies in the folder before the last. */
  uploadMod(id: string, file: File, how: { replace: boolean; onProgress: (share: number) => void; signal: AbortSignal }): Promise<void>;
  /** These work only on a stopped or crashed server without a backup or restore running, and never on a file of Specula, uploadMod too. name as in Server.mods. The new state counts from the next start. */
  switchMod(id: string, name: string, on: boolean): Promise<void>;
  /** Asks. */
  removeMod(id: string, name: string): Promise<void>;
  /** A running server stops for it and starts again. Settles once the backup is written. */
  createBackup(id: string): Promise<void>;
  /** Only on a stopped or crashed server without a backup or restore running, and it stays stopped. Answers once it has begun, the end comes with Server.restored. Until then no start, backup, deleted backup, change to its mods, removal or second restore. Asks. */
  restoreBackup(id: string, backupId: string): Promise<void>;
  /** Asks. */
  deleteBackup(id: string, backupId: string): Promise<void>;
  /** An address that downloads the backup, once and soon. Asks. */
  backupLink(id: string, backupId: string): Promise<string>;
  /** Accepting closes every open request of that name, declining only this one. Fails with gone when it has an answer already. Accepting fails with banned while a ban lasts for the name or the Discord person behind it. */
  answerRequest(id: string, requestId: string, accept: boolean): Promise<void>;
  /** Needs the right for players. Deletes it, nothing is told to who wrote it. A kick or a ban closes none. */
  closeReport(id: string, reportId: string): Promise<void>;
  /** Needs the right for players, as the next. The address comes only this once. At most MAX_LINKS can be open. All links of someone end when they lose that right on the server, and on every server when someone else sets their password. Both fail while links are off: then every link counts as expired, and works again afterwards if its time is not over. */
  makeLink(id: string, plan: LinkPlan): Promise<MadeInvite>;
  /** Does nothing for one that is over already. */
  endLink(id: string, linkId: string): Promise<void>;
  /** Fails on anything but a picture, GIF or video, and on a big one. It counts once the page is saved with it. */
  uploadBackground(id: string, page: PublicPageName, file: File): Promise<Media>;
  /** Needs no session. Null for a page that is off, exactly as for a server that is not there. */
  status(id: string): Promise<PublicStatus | null>;
  /** For everyone who can see the server, with the players on it. For the rest as status, also while Account.ownPassword is false. */
  map(id: string): Promise<PublicMap | null>;
  /** As status. */
  reportPage(id: string): Promise<PublicReportPage | null>;
  /** Needs no session. Both names have to fit isPlayerName and the text isReportText. sent is all a stranger learns, also for a name nobody knows or that is banned. later: too many from this address or too many open ones, without saying which. gone: the page is off or the server is not there. */
  report(id: string, values: TypedReport): Promise<"sent" | "later" | "gone">;
  /** These three need no session, the token is the key. Looking at an invite does not use it up. One from Discord counts as expired while /whitelist is off for its server, and once that moved to another Discord server. The note is text, tidyNote cuts it and says whether there is one. */
  invite(token: string): Promise<Invite>;
  /** note: one is required and this has none, asked again when it is sent and before anything about the name. It uses up neither the link nor one of the names an hour. refused: a ban lasts for the name or for the Discord person behind it. later: too many requests are open, Mojang does not answer or a direct link could not change the whitelist. The link stays good then, as after listed. Fails with noSuchPlayer when nobody in Minecraft has the name. An invite link gives back the token for joinAnswer when it worked, Discord people hear from the bot. */
  requestJoin(token: string, name: string, note: string): Promise<FormAnswer | { answer: string }>;
  /** Null for an unknown token, 30 days after the request, and for an accepted player who is not on the whitelist any more or banned. A ban declines an open request. */
  joinAnswer(token: string): Promise<JoinAnswer | null>;
};
