import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, onTestFinished, vi } from "vitest";
import { samePlayer } from "../../shared/playerName.ts";
import { Refusal } from "./http/errors.ts";
import type { Player } from "./mojang.ts";
import { serverFiles } from "./serverFiles.ts";
import { filledApp } from "./testAccounts.ts";
import { pretend } from "./testHelper.ts";
import { testFolder } from "./testParts.ts";
import { fakeRcon, rconPacket } from "./testRcon.ts";

export const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
export const [FOX, TOM, LENA, NEW] = [1, 2, 3, 4].map(uuid);
export const fox = { uuid: FOX, name: "Mossfox" };
export const tom = { uuid: TOM, name: "TinkerTom" };
export const lena = { uuid: LENA, name: "lena_baut" };
export type Operator = Player & { level: number; bypassesPlayerLimit: boolean };
export const QUICK = { again: { first: 5, longest: 20 }, watch: { soon: 5, look: 20, players: 60_000, rules: 60_000, longest: 60_000 }, pause: 5, tries: 1, lists: { look: 20, broken: 60_000, most: 300, often: 20, waits: 2000 } };

/** The filled app with a Mojang that knows a few players, and a game that reads its file only for a reload. */
export async function filled({ lists = QUICK.lists } = {}) {
  const dataDir = testFolder();
  // eslint-disable-next-line no-restricted-syntax -- here the test is the game
  const pathOf = (server = "survival", file = "whitelist.json") => join(dataDir, "servers", server, file);
  const bansOf = () => pathOf("survival", "banned-players.json");
  const bans = () => (existsSync(bansOf()) ? (JSON.parse(readFileSync(bansOf(), "utf8")) as { uuid: string; name: string }[]) : []);
  /** Somebody bans them in the game, or it does what Specula sent. */
  const banIn = ({ uuid, name }: { uuid: string; name: string }, reason = "", source = "Server") => writeFileSync(bansOf(), JSON.stringify([...bans(), { uuid, name, created: "2027-01-01 10:00:00 +0000", source, expires: "forever", reason }]));
  const game = { names: [] as string[],
    /** Whether only those on the list get in, and who that is. */
    isOn: true, letsIn: (name: string) => !game.isOn || game.operators.has(players.get(name.toLowerCase())?.uuid ?? "") || game.names.some((one) => samePlayer(one, name)),
    deaf: false, mute: false, old: false, team: "", ran: [] as string[],
    /** In ms before each answer. */
    slow: 0,
    /** Whether it does what it is told about bans. */
    bans: true,
    /** Who plays. */
    online: [] as Player[],
    /** Paper: it knows minecraft: before a command, and a plugin takes over the whitelist without it. */
    plugins: false,
    /** What list uuids says instead, and null for no answer. */
    says: undefined as string | null | undefined,
    /** ops.json as the game keeps it in memory, and whom it knows by a name before it asks Mojang. */
    operators: new Map<string, Operator>(), cache: new Map<string, Player>(),
    /** Right before and after a command about a player ran. The answer waits for the second. */
    before: () => {}, after: (): unknown => undefined,
  };
  const list = () => (existsSync(pathOf()) ? (JSON.parse(readFileSync(pathOf(), "utf8")) as { name: string }[]) : []);
  const opsPath = (server = "survival") => join(pathOf(server), "..", "ops.json");
  /** The game writes the file before it answers. */
  const saveOps = (answer: string) => (writeFileSync(opsPath(), JSON.stringify([...game.operators.values()], null, 2)), answer);
  const op = (command: string, name: string) => {
    // Minecraft 1.12 looks a deop up in its list, by the name that stands there.
    if (game.old && command === "deop") {
      const one = [...game.operators.values()].find((one) => samePlayer(one.name, name));
      return one && game.operators.delete(one.uuid) ? saveOps(`De-opped ${name}`) : `Could not de-op ${name}`;
    }
    const player = game.cache.get(name.toLowerCase()) ?? players.get(name.toLowerCase());
    if (!player) return "That player does not exist";
    if (command === "deop") return game.operators.delete(player.uuid) ? saveOps(`Made ${player.name} no longer a server operator`) : "Nothing changed. The player is not an operator";
    if (game.operators.has(player.uuid)) return "Nothing changed. The player already is an operator";
    game.operators.set(player.uuid, { ...player, level: 3, bypassesPlayerLimit: false });
    return saveOps(`Made ${player.name} a server operator`);
  };
  const about = (command: string, name: string, reason?: string) => {
    if (command !== "kick") return op(command, name);
    const player = game.online.find((one) => samePlayer(one.name, name));
    if (!player) return game.old ? `Player '${name}' cannot be found` : "No player was found";
    game.online = game.online.filter((one) => one !== player);
    return game.old ? `Kicked ${player.name} from the game` : `Kicked ${game.team}${player.name}: ${reason ?? "Kicked by an operator"}`;
  };
  const rcon = await fakeRcon({
    async instead(socket, { id, type, text }) {
      if (type === 3) return void socket.write(rconPacket(id, 2, "")), true;
      if (game.slow) await sleep(game.slow);
      const own = game.plugins ? text.replace(/^minecraft:/, "") : text;
      if (own === "list uuids") {
        const says = game.says === undefined ? `There are ${game.online.length} of a max of 20 players online: ${game.online.map((one) => `${one.name} (${one.uuid})`).join(", ")}` : game.says;
        return void (says !== null && socket.write(rconPacket(id, 0, says))), true;
      }
      const [, command, name, reason] = /^(kick|op|deop) (\S+)(?: (.*))?$/.exec(own) ?? [];
      if (command) {
        game.ran.push(text);
        game.before();
        const answer = game.deaf ? "No" : about(command, name, reason);
        await game.after();
        return void (game.mute || socket.write(rconPacket(id, 0, answer))), true;
      }
      const [, who, why] = /^ban (\S+) ?(.*)$/s.exec(game.plugins && own === text ? "" : own) ?? [];
      const banned = who && game.bans && players.get(who.toLowerCase());
      if (banned) return banIn(banned, why, "Rcon"), void socket.write(rconPacket(id, 0, `Banned ${who}: ${why}`)), true;
      if (!own.startsWith("whitelist") || (game.plugins && own === text)) return void socket.write(rconPacket(id, 0, "No")), true;
      game.ran.push(text);
      if (game.mute) return true;
      if (own === "whitelist reload" && !game.deaf) game.names = list().map(({ name }) => name);
      const [, turned] = /^whitelist (on|off)$/.exec(own) ?? [];
      if (turned) {
        const was = game.isOn;
        if (!game.deaf) game.isOn = turned === "on";
        return void socket.write(rconPacket(id, 0, game.deaf ? "No" : game.old ? `Turned ${turned} the whitelist` : `Whitelist is ${was === game.isOn ? "already" : "now"} turned ${turned}`)), true;
      }
      const { length } = game.names;
      // Minecraft 1.12 says it in other words.
      const old = `There are ${length} (out of 3 seen) whitelisted players:${game.names.join(", ").replace(/, ([^,]*)$/, " and $1")}`;
      const answer = own === "whitelist reload" ? "Reloaded the whitelist" : game.old ? old : length ? `There are ${length} whitelisted player(s): ${game.names.join(", ")}` : "There are no whitelisted players";
      return void socket.write(rconPacket(id, 0, answer)), true;
    },
  });
  onTestFinished(() => rcon.close());
  const players = new Map([["mossfox", { name: "Mossfox", uuid: FOX }], ["tinkertom", { name: "TinkerTom", uuid: TOM }], ["lena_baut", { name: "lena_baut", uuid: LENA }]]);
  const playerCalled = vi.fn(async (name: string) => {
    const player = players.get(name.toLowerCase());
    if (!player) throw new Refusal("noSuchPlayer");
    return player;
  });
  const nameOf = vi.fn(async (id: string) => {
    const player = [...players.values()].find((one) => one.uuid === id);
    if (!player) throw new Refusal("noSuchPlayer");
    return player.name;
  });
  const docker = pretend({}, "127.0.0.1");
  const load = () => (game.names = list().map(({ name }) => name), game.isOn = /^white-list=true$/m.test(readFileSync(pathOf("survival", "server.properties"), "utf8")), game.operators = new Map(existsSync(opsPath()) ? (JSON.parse(readFileSync(opsPath(), "utf8")) as Operator[]).map((one) => [one.uuid, one]) : []));
  const helper = { ...docker.helper, start: async (id: string) => (load(), await docker.helper.start(id)) };
  const said: string[] = [];
  const given = { config: { dataDir }, mojang: { playerCalled, nameOf }, docker: { ...QUICK, lists, helper, rconPort: rcon.port, say: (line: string) => void said.push(line) } };
  const all = await filledApp(given);
  const { parts } = all;
  const { db } = parts;
  db.exec("UPDATE servers SET port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  for (const id of ["survival", "creative"]) await serverFiles(dataDir, id).create();
  onTestFinished(() => (parts.control.close(), parts.whitelist.close(), parts.bans.close(), parts.operators.close(), parts.kicks.close(), parts.live.close()));
  const stateIs = (state: string, id = "survival") => expect.poll(() => db.prepare("SELECT state FROM servers WHERE id = ?").pluck().get(id), { timeout: 4000 }).toBe(state);
  const owner = { name: "olivia" } as never;
  return {
    ...all, db, given, docker, rcon, game, banIn, bans, players, playerCalled, nameOf, said, pathOf, opsPath, stateIs,
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      const stream = await page.listen();
      const seen = (server = "survival") => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === server ? [event.server.whitelist] : [])).at(-1);
      return { ...page, seen };
    },
    start: async () => (parts.control.power("survival", "start", () => owner), await stateIs("online"), await parts.whitelist.look("survival")),
    stop: async () => (parts.control.power("survival", "stop", () => owner), await stateIs("offline")),
    file: (server?: string) => JSON.parse(readFileSync(pathOf(server), "utf8")) as { uuid: string; name: string }[],
    put: (entries: unknown, server?: string, file?: string) => writeFileSync(pathOf(server, file), typeof entries === "string" ? entries : JSON.stringify(entries)),
    rows: () => db.prepare("SELECT server, uuid, name FROM whitelist ORDER BY rowid").raw().all(),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind LIKE '%listed' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
  };
}
