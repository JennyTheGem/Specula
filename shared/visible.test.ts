import { expect, test } from "vitest";
import type { Account } from "./contract.ts";
import type { Server, ServerEvent } from "./server.ts";
import { eventFor, serverFor } from "./visible.ts";

const account = (access: Partial<Pick<Account, "admin" | "servers">>): Account => ({ id: "a", name: "someone", ownPassword: true, admin: false, servers: {}, ...access }) as Account;
const helper = account({ servers: { survival: "helper" } });
const moderator = account({ servers: { survival: "moderator" } });
const admin = account({ admin: true });
const stranger = account({ servers: { creative: "moderator" } });

/** Nothing in it is what stands there without the right. */
const SERVER: Server = {
  id: "survival",
  name: "Survival",
  type: "Fabric",
  version: "1.21.11",
  world: { type: "Fabric", version: "1.21.8" },
  address: "mc.example.org",
  accent: "#336699",
  icon: "/api/icon",
  state: "online",
  since: 1,
  restartAfterCrash: true,
  restartNeeded: true,
  maxPlayers: 20,
  memory: { used: 1, limit: 4 },
  cpu: 5,
  online: [{ name: "Mossfox", joinedAt: 1 }],
  whitelist: ["Mossfox"],
  banned: [{ player: "Birkenrinde", until: null, reason: "" }],
  requests: [{ id: "r", name: "Finn", discord: "finn", at: 1 }],
  links: [{ id: "l", name: "Forum", by: "mira", at: 1, until: 2, uses: 1, used: 0, direct: false, note: "required" }],
  joinNote: "required",
  reports: [{ id: "p", from: "discord", player: "Mossfox", discord: null, by: "finn", at: 1, text: "took my boat" }],
  discordBans: "Our server",
  discordNames: [{ player: "Mossfox", discord: "mossfox" }],
  backups: [{ id: "b", at: 1, size: 1, automatic: true, ran: { type: "Fabric", version: "1.21.11" } }],
  backingUp: true,
  restoring: { id: "b", at: 1 },
  restored: { of: 1, worked: true },
  map: "/map",
  countdown: { action: "restart", until: 9, message: "" },
  maintenance: { since: 1, always: { operators: true, admins: true } },
  commands: [{ id: "c", name: "day", command: "time set day" }],
  nextJob: { action: "backup", at: 9, timeZone: "Europe/Berlin" },
  mods: [{ name: "better-lanterns-2.1.0.jar", size: 1, on: true }],
};
const HELPER = ["id", "name", "type", "version", "address", "accent", "icon", "state", "since", "restartAfterCrash", "restartNeeded", "maxPlayers", "memory", "cpu", "online", "requests", "map", "countdown", "maintenance"];
const MODERATOR = [...HELPER, "whitelist", "banned", "links", "joinNote", "reports", "discordBans", "discordNames"];

/** The names of the fields that came through as they are. */
const filled = (who: Account) => Object.entries(serverFor(who, SERVER)!).filter(([key, value]) => value === SERVER[key as keyof Server]).map(([key]) => key).sort();

test("each role gets exactly the fields of its list, and the rest is empty", () => {
  expect(filled(helper)).toEqual([...HELPER].sort());
  expect(filled(moderator)).toEqual([...MODERATOR].sort());
  expect(filled(admin)).toEqual(Object.keys(SERVER).sort());
  const nothing = { world: null, backups: [], backingUp: false, restoring: null, restored: null, commands: [], nextJob: null, mods: null };
  expect(serverFor(moderator, SERVER)).toEqual({ ...SERVER, ...nothing });
  expect(serverFor(helper, SERVER)).toEqual({ ...SERVER, ...nothing, whitelist: [], banned: [], links: [], joinNote: null, reports: null, discordBans: null, discordNames: [] });
  expect(serverFor(stranger, SERVER)).toBeNull();
});

test("a field that is not in the table reaches nobody", () => {
  const more = { ...SERVER, rconPassword: "secret" };
  for (const who of [helper, moderator, admin]) expect(Object.keys(serverFor(who, more)!).sort()).toEqual(Object.keys(SERVER).sort());
});

test("each event reaches only who may hear it, and an unknown one nobody", () => {
  const about = { serverId: "survival" };
  const events: [ServerEvent, string][] = [
    [{ type: "server", server: SERVER }, "helper moderator admin"],
    [{ type: "removed", ...about }, "helper moderator admin"],
    [{ type: "log", ...about, lines: [] }, "admin"],
    [{ type: "settings", ...about }, "admin"],
    [{ type: "activity" }, "admin"],
    [{ type: "discord" }, "admin"],
    [{ type: "owner", id: "a" }, "admin"],
    [{ type: "accounts" }, "admin"],
    [{ type: "minecraftName", name: null }, "admin"],
    [{ type: "sessions" }, "stranger helper moderator admin"],
    [{ type: "password", own: true }, "stranger helper moderator admin"],
    [{ type: "ended" }, "stranger helper moderator admin"],
    [{ type: "ready" }, "stranger helper moderator admin"],
    [{ type: "lost" }, "stranger helper moderator admin"],
    ...["secret", "constructor", "__proto__"].map((type): [ServerEvent, string] => [{ type } as never, ""]),
  ];
  const people = Object.entries({ stranger, helper, moderator, admin });
  for (const [event, who] of events) expect([event.type, people.filter(([, one]) => eventFor(one, event)).map(([name]) => name).join(" ")]).toEqual([event.type, who]);
  // Cut down on the way too.
  expect(eventFor(helper, { type: "server", server: SERVER })).toEqual({ type: "server", server: serverFor(helper, SERVER) });
});
