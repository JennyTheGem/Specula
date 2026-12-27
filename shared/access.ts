import type { Account, Role } from "./contract.ts";

/** answer: join requests. players: kick, ban, whitelist. manage: everything else, admins only. */
export type Right = "answer" | "players" | "manage";

const RIGHTS = new Map<Role, Right[]>([
  ["moderator", ["answer", "players"]],
  ["helper", ["answer"]],
]);

export const roleOn = (servers: Account["servers"], serverId: string) => (Object.hasOwn(servers, serverId) ? servers[serverId] : null);

/** Without a server it asks for the whole install. The backend enforces the same rules, the pages only hide. */
export function can(account: Account | null | undefined, serverId: string | undefined, right: Right): boolean {
  if (!account) return false;
  if (account.admin) return true;
  const role = serverId === undefined ? null : roleOn(account.servers, serverId);
  return role !== null && (RIGHTS.get(role)?.includes(right) ?? false);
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
