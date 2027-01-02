import type { Call } from "./calls.ts";
import type { Access, Account, Role } from "./contract.ts";

export const ACTIONS = ["restart", "stop", "backup"] as const;
/** What a countdown can end with. */
export type PlannedAction = (typeof ACTIONS)[number];
/** Where settings were saved: a tab of a server's settings, or its Discord page. */
export type SettingsTab = "general" | "minecraft" | "backups" | "schedule" | "countdown" | "pages" | "discord";

export const KEEP_DAYS = 90;
/** Wrong passwords of one account go into one entry this long, then into the next. */
export const COUNT_FOR = 10 * 60_000;
export const ACTIVITY_PAGE = 50;

export const ACCOUNT_PARTS = ["role", "servers", "password"] as const;
export type AccountPart = (typeof ACCOUNT_PARTS)[number];

/** What a change of an account was about. An overall admin has every server, so then only the role counts. */
export function changedParts(before: Access, after: Access, password: boolean): AccountPart[] {
  const both = !before.admin && !after.admin;
  const ids = (from: Access, without: Access) => Object.keys(from.servers).filter((id) => !Object.hasOwn(without.servers, id));
  const role = before.admin !== after.admin || (both && Object.entries(after.servers).some(([id, now]) => Object.hasOwn(before.servers, id) && before.servers[id] !== now));
  const servers = both && ids(before, after).length + ids(after, before).length > 0;
  return ACCOUNT_PARTS.filter((part) => ({ role, servers, password })[part]);
}

/** What an account may do now: "coOwner" for an owner who is not the main one, "admin" for an overall one, or on how many servers it is what. No names of servers: there can be many, and they change. An entry from before servers had admins has no number for them. */
export type RoleNow = "coOwner" | "admin" | { admin?: number; moderator: number; helper: number };
type Now = Access & Pick<Account, "coOwner">;
const roleNow = ({ admin, servers, coOwner }: Now): RoleNow => {
  if (coOwner) return "coOwner";
  const on = (role: Role) => Object.values(servers).filter((one) => one === role).length;
  return admin ? "admin" : { admin: on("admin"), moderator: on("moderator"), helper: on("helper") };
};
export const accountAdded = (account: string, access: Access): Deed => ({ kind: "accountAdded", account, role: roleNow(access) });
/** A password alone says nothing about the role. */
export const accountChanged = (account: string, parts: AccountPart[], now: Now): Deed => ({ kind: "accountChanged", account, parts, ...(parts.some((part) => part !== "password") && { role: roleNow(now) }) });

/** What happened and what its sentence needs, never a password, token, code or link. containerRemoved: Specula started and found one in Docker for a server that is not there. staysDown: it crashed, and the last new try did not help either. diskKeptOff: it should have started, but the disk had no room, so it stays off. passwordWrong: in a question of an open session, also when only the code was wrong. codeMissing: the right password at a sign in that never got its code, so someone may know the password. twoFactorAgain: a new secret took the place of the old one. triedTooOften: the last wrong one, which ended the session. everyoneSignedOut: by npm run end-sessions. ownCopyPutBack: by npm run restore-own. */
export type Deed =
  | { kind: "setUp" | "signIn" | "signOut" | "triedTooOften" | "otherSessionsEnded" | "everyoneSignedOut" | "passwordChanged" | "minecraftNameRemoved" | "playerForgotten" | "twoFactorOn" | "twoFactorAgain" | "twoFactorOff" | "recoveryCodesMade" | "recoveryCodeUsed" | "serverAdded" | "serverRemoved" | "containerRemoved" | "ownCopyFailed" | "ownCopyPutBack" | "started" | "startFailed" | "restarted" | "crashed" | "staysDown" | "diskKeptOff" | "maintenanceOff" | "backupMade" | "discordTokenSet" | "discordTokenReplaced" | "discordTokenRemoved" }
  /** count: the wrong tries in the ten minutes from this entry on. The log counts, an entry from before it did has none. */
  | { kind: "signInFailed" | "passwordWrong" | "codeMissing"; count?: number }
  /** unclean: it did not end with exit code 0, so its last minutes may be missing. diskStopped: Specula did it, because the disk was nearly full. */
  | { kind: "stopped" | "diskStopped"; unclean?: true }
  | { kind: "sessionEnded"; browser: string | null; system: string | null }
  | { kind: "accountRemoved" | "twoFactorReset"; account: string }
  /** handedOver: the main owner made them the main owner. The next two are about another owner, and with ownerGivenUp it is who did it. */
  | { kind: "handedOver" | "ownerGiven" | "ownerTaken" | "ownerGivenUp"; account: string }
  /** An older entry has no role. */
  | { kind: "accountAdded"; account: string; role?: RoleNow }
  | { kind: "accountChanged"; account: string; parts: AccountPart[]; role?: RoleNow }
  | { kind: "countdownPlanned"; action: PlannedAction; seconds: number }
  | { kind: "countdownCancelled"; action: PlannedAction }
  /** diskStop: whether the server stops when the disk is nearly full. */
  | { kind: "crashRestart" | "diskStop"; on: boolean }
  | { kind: "callSwitched"; call: Call; on: boolean }
  /** kicked: how many players had to leave. */
  | { kind: "maintenanceOn" | "maintenanceChanged"; kicked: number }
  | { kind: "settingsSaved"; tabs: SettingsTab[] }
  /** Without the arguments of a command that can carry secrets. */
  | { kind: "command"; text: string }
  | { kind: "commandSaved" | "commandChanged" | "commandRemoved"; name: string }
  /** The reason can be empty. */
  | { kind: "kicked"; player: string; reason: string }
  /** lasts in ms, left out for forever. discord: the bot was asked to ban them in Discord too. */
  | { kind: "banned"; player: string; reason: string; lasts?: number; discord?: true }
  /** banEnded: its time ran out, by the server itself. */
  | { kind: "unbanned" | "banEnded" | "listed" | "unlisted" | "accepted" | "declined" | "reportClosed" | "minecraftNameSet" | "deopped"; player: string }
  /** lasts in ms, null for one without an end. uses is null for any number of players. */
  | { kind: "linkMade"; direct: boolean; uses: number | null; lasts: number | null }
  /** account is who made the link. joinedByLink: a player used a direct one, so it is by the server. */
  | { kind: "linkEnded"; account: string }
  | { kind: "joinedByLink"; player: string; account: string }
  /** file is its name, never what is in it. */
  | { kind: "modUploaded" | "modReplaced" | "modRemoved"; file: string }
  | { kind: "modSwitched"; file: string; on: boolean }
  /** `of` is when the backup was made. */
  | { kind: "backupDeleted" | "backupDownloaded" | "backupRestored" | "restoreFailed"; of: number };
export type ActivityKind = Deed["kind"];
/** These are counted. Their entry stays where the first try was: a page asks by id for what is older, so one that moved would be missing or there twice. Whoever goes on gets the next entry on top. */
export const COUNTED = new Set<ActivityKind>(["signInFailed", "passwordWrong", "codeMissing"]);

export const ACTIVITY_GROUPS = ["accounts", "server", "players", "backups", "settings"] as const;
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number];
export const GROUP_OF: Record<ActivityKind, ActivityGroup> = {
  setUp: "accounts",
  signIn: "accounts",
  signOut: "accounts",
  signInFailed: "accounts",
  passwordWrong: "accounts",
  triedTooOften: "accounts",
  sessionEnded: "accounts",
  otherSessionsEnded: "accounts",
  everyoneSignedOut: "accounts",
  passwordChanged: "accounts",
  minecraftNameSet: "accounts",
  minecraftNameRemoved: "accounts",
  codeMissing: "accounts",
  twoFactorOn: "accounts",
  twoFactorAgain: "accounts",
  twoFactorOff: "accounts",
  twoFactorReset: "accounts",
  recoveryCodesMade: "accounts",
  recoveryCodeUsed: "accounts",
  accountAdded: "accounts",
  accountChanged: "accounts",
  accountRemoved: "accounts",
  handedOver: "accounts",
  ownerGiven: "accounts",
  ownerTaken: "accounts",
  ownerGivenUp: "accounts",
  serverAdded: "server",
  serverRemoved: "server",
  containerRemoved: "server",
  started: "server",
  startFailed: "server",
  stopped: "server",
  restarted: "server",
  crashed: "server",
  staysDown: "server",
  diskStopped: "server",
  diskKeptOff: "server",
  countdownPlanned: "server",
  countdownCancelled: "server",
  command: "server",
  commandSaved: "server",
  commandChanged: "server",
  commandRemoved: "server",
  kicked: "players",
  banned: "players",
  unbanned: "players",
  banEnded: "players",
  listed: "players",
  unlisted: "players",
  accepted: "players",
  declined: "players",
  reportClosed: "players",
  deopped: "players",
  playerForgotten: "players",
  linkMade: "players",
  linkEnded: "players",
  joinedByLink: "players",
  backupMade: "backups",
  ownCopyFailed: "backups",
  ownCopyPutBack: "backups",
  backupDeleted: "backups",
  backupDownloaded: "backups",
  backupRestored: "backups",
  restoreFailed: "backups",
  settingsSaved: "settings",
  crashRestart: "settings",
  diskStop: "settings",
  callSwitched: "settings",
  maintenanceOn: "server",
  maintenanceChanged: "server",
  maintenanceOff: "server",
  modUploaded: "server",
  modReplaced: "server",
  modRemoved: "server",
  modSwitched: "server",
  discordTokenSet: "settings",
  discordTokenReplaced: "settings",
  discordTokenRemoved: "settings",
};

/** An account, or what stands in its place: a failed sign in with a name no account has, a planned job, the server by itself, or a command on the machine. */
export type By = { id: string; name: string } | "unknown" | "schedule" | "server" | "script";

/** Names stay as they were when it happened. playerThere: whether that player has a page now. */
export type Activity = Deed & { id: string; at: number; by: By; server: { id: string; name: string } | null; playerThere?: boolean };

/** Left out means all. person is the id of an account: when one is removed, the next can have its name. */
export type ActivityFilter = { server?: string; person?: string; groups?: ActivityGroup[] };

/** Someone who did something, also when the account is removed. last: when their newest entry was. */
export type ActivityPerson = { id: string; name: string; removed: boolean; last: number };
/** By name, of those with the same one the latest first: only a removed one leaves its name to another. */
export const inOrder = (people: ActivityPerson[]) => people.sort((a, b) => a.name.localeCompare(b.name) || b.last - a.last);

/** Newest first. people and servers are everyone and everything in the whole log, for the filters. */
export type ActivityPage = { entries: Activity[]; more: boolean; people: ActivityPerson[]; servers: { id: string; name: string }[] };
