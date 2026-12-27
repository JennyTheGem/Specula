import type { Account, Role } from "./api/types";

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
export const isUserName = (name: unknown) => typeof name === "string" && /^[\w.-]{3,32}$/.test(name);
export const isPassword = (password: unknown) => typeof password === "string" && password.length >= 10;
