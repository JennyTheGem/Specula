// The accounts, sessions and setup part of the contract, for the pages and the backend. The rest is in frontend/src/api/types.ts.

export type ServerType = "Fabric" | "Quilt" | "NeoForge" | "Forge" | "Paper" | "Purpur" | "Vanilla";

/** What someone is on one server. admin: everything there that an overall admin can do, and nothing about the whole install. */
export type Role = "admin" | "moderator" | "helper";
/** admin: an overall admin, who may do everything on every server and with the install. servers is ignored then. True for the main owner and other owners too. servers: the role on each one. For everyone but overall admins a server without a role does not exist. */
export type Access = { admin: boolean; servers: Record<string, Role> };
/** Only what changes, the rest stays as it is by then. In servers too: null takes the role away, a server left out keeps its own. */
export type AccessChanges = { admin?: boolean; servers?: Record<string, Role | null> };
/** ownPassword: false when someone else set the password last, so they know it: until the person chose their own, only session, changePassword and signOut work. Only the person and those who manage accounts get that.
 * minecraftName: only an overall admin has one, missing while it is not set.
 * twoFactor: signing in and every question for the password ask for a code too. Missing while it is off, only the person and those who manage accounts get it.
 * owner: exactly one account is the main owner, the one of the setup at first. Nobody else can change it, only handOver moves it.
 * coOwner: another owner, as many as wanted. They can do what an overall admin can, and only the main owner can change them. Only giveOwner, takeOwner, giveUpOwner and handOver move it.
 * No other call takes these two fields. */
export type Account = { id: string; name: string; ownPassword: boolean; minecraftName?: string; twoFactor?: true } & Access & ({ owner?: never; coOwner?: never } | { admin: true; owner: true; coOwner?: never } | { admin: true; coOwner: true; owner?: never });
/** confirmedFor: how many ms dangerous actions still work without the password. In ms, so a wrong clock does not matter. */
export type SignedIn = { status: "signedIn"; account: Account; confirmedFor: number };
/** The password was right, and the account has two-factor on: nobody is signed in until the code follows within expiresIn (ms) from the same browser. */
export type CodeNeeded = { status: "code"; expiresIn: number };
/** The own two-factor. codesLeft: recovery codes that still work. */
export type TwoFactor = { on: boolean; codesLeft: number };
/** What an authenticator app needs, shown once. secret: to type by hand. address: what the QR code holds. It counts after its first right code, from this session and within expiresIn (ms). */
export type TwoFactorSecret = { secret: string; address: string; expiresIn: number };
export type Session = { status: "setup" | "signedOut" } | SignedIn;

/** One place where the account is signed in. The id is not its token. Browser and system are short names such as Edge and Windows, null when unknown. The address is where the sign in came from. usedAt is right to the minute. */
export type OpenSession = { id: string; browser: string | null; system: string | null; address: string; signedInAt: number; usedAt: number; current: boolean };

/** timeZone is a name like Europe/Berlin. versions: what a new server of each type can be, newest first. The types do not have the same ones. serverMemory: how many of the hostMemory all servers together can have, both in whole GB. */
export type SetupInfo = { hostMemory: number; serverMemory: number; hostCores: number; timeZone: string; types: ServerType[]; versions: Record<ServerType, string[]> };
/** Whether this browser has typed the setup code (the backend knows it by a cookie), and how many ms until the next try. */
export type SetupAccess = { accepted: boolean; waitFor: number };
/** version: one that SetupInfo has for this type, any other pair is refused. memory in GB. */
export type NewServer = { name: string; type: ServerType; version: string; memory: number };
/** The token is empty when that step was skipped. eula: whether they accept Minecraft's terms, without that nothing is saved. */
export type SetupValues = { user: string; password: string; discordToken: string; eula: boolean; server: NewServer };
