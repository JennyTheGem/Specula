import type { Account, Role } from "./contract.ts";

/** answer: join requests. players: kick, ban, whitelist. manage: everything else on a server. Without a server it is about the whole install, and only overall admins and owners have it. */
export type Right = "answer" | "players" | "manage";

const RIGHTS = new Map<Role, Right[]>([
  ["admin", ["answer", "players", "manage"]],
  ["moderator", ["answer", "players"]],
  ["helper", ["answer"]],
]);

const rightsOf = (role: Role | null) => (role && RIGHTS.get(role)) || [];
/** Giving or raising a role: with it someone may do what they could not before. Needs the password, taking or lowering one does not. */
export const isRaise = (before: Role | null, after: Role | null) => rightsOf(after).some((right) => !rightsOf(before).includes(right));

export const roleOn = (servers: Account["servers"], serverId: string) => (Object.hasOwn(servers, serverId) ? servers[serverId] : null);

/** Without a server it asks for the whole install, and no role on a server ever gives that. The backend enforces the same rules, the pages only hide. */
export function can(account: Account | null | undefined, serverId: string | undefined, right: Right): boolean {
  if (!account) return false;
  if (account.admin) return true;
  return serverId !== undefined && rightsOf(roleOn(account.servers, serverId)).includes(right);
}

/** Whether they may change this account, set its password, reset its two-factor or remove it. Never the own one or the main owner's, and that of another owner only as the main owner. */
export const mayChange = (account: Account, other: Account) => can(account, undefined, "manage") && other.id !== account.id && !other.owner && (!other.coOwner || account.owner === true);

/** Whether they manage the install or at least one server. */
export const managesAny = (account: Account) => can(account, undefined, "manage") || Object.keys(account.servers).some((id) => can(account, id, "manage"));

/** Settings of a server that only overall admins change, since all servers share the machine. */
const OVERALL_SETTINGS = ["general.memory", "general.cpu"];
/** Whether they may save these changes to a server's settings. One field that is not theirs refuses all of it. */
export function maySave(account: Account, serverId: string, changes: object) {
  if (can(account, undefined, "manage")) return true;
  const has = (from: unknown, key: string) => typeof from === "object" && from !== null && Object.hasOwn(from, key);
  const overall = OVERALL_SETTINGS.map((name) => name.split(".")).some(([section, field]) => has(changes, section) && has(changes[section as keyof object], field));
  return can(account, serverId, "manage") && !overall;
}

/** Plain letters only, so no name looks like another one. */
export const isUserName = (name: unknown) => typeof name === "string" && /^[A-Za-z0-9._-]{3,32}$/.test(name);

const count = (text: string) => Array.from(text).length;
/** 10 to 200 characters, and 8 of them are left without the account's name. */
export function isPassword(password: unknown, name: string) {
  if (typeof password !== "string") return false;
  // A letter such as ä can be typed as one character or as two.
  const text = password.normalize("NFC");
  return count(text) >= 10 && count(text) <= 200 && count(text.toLowerCase().replaceAll(name.toLowerCase(), "")) >= 8;
}
