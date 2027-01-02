import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
export const QUICK = { again: { first: 5, longest: 20 }, watch: { soon: 5, look: 20, players: 60_000, rules: 60_000, longest: 60_000 }, pause: 5, tries: 1, lists: { look: 20, broken: 60_000, most: 300, often: 20, waits: 2000 } };

/** The filled app with a Mojang that knows a few players, and a game that reads its file only for a reload. */
export async function filled({ lists = QUICK.lists } = {}) {
  const dataDir = testFolder();
  // eslint-disable-next-line no-restricted-syntax -- here the test is the game
  const pathOf = (server = "survival") => join(dataDir, "servers", server, "whitelist.json");
  const game = { names: [] as string[], deaf: false, mute: false, old: false, team: "", ran: [] as string[],
    /** Who plays. */
    online: [] as Player[],
    /** Paper: it knows minecraft: before a command, and a plugin takes over the whitelist without it. */
    plugins: false,
    /** What list uuids says instead, and null for no answer. */
    says: undefined as string | null | undefined,
    /** Right before and after a command about a player ran. The answer waits for the second. */
    before: () => {}, after: (): unknown => undefined,
  };
  const list = () => (existsSync(pathOf()) ? (JSON.parse(readFileSync(pathOf(), "utf8")) as { name: string }[]) : []);
  const about = (command: string, name: string, reason?: string) => {
    const player = game.online.find((one) => samePlayer(one.name, name));
    if (command !== "kick") return "Unknown or incomplete command, see below for error";
    if (!player) return "No player was found";
    game.online = game.online.filter((one) => one !== player);
    return `Kicked ${game.team}${player.name}: ${reason ?? "Kicked by an operator"}`;
  };
  const rcon = await fakeRcon({
    async instead(socket, { id, type, text }) {
      if (type === 3) return void socket.write(rconPacket(id, 2, "")), true;
      const own = game.plugins ? text.replace(/^minecraft:/, "") : text;
      if (own === "list uuids") {
        const says = game.says === undefined ? `There are ${game.online.length} of a max of 20 players online: ${game.online.map((one) => `${one.name} (${one.uuid})`).join(", ")}` : game.says;
        return void (says !== null && socket.write(rconPacket(id, 0, says))), true;
      }
      const [, command, name, reason] = /^(kick) (\S+)(?: (.*))?$/.exec(own) ?? [];
      if (command) {
        game.ran.push(text);
        game.before();
        const answer = game.deaf ? "No" : about(command, name, reason);
        await game.after();
        return void (game.mute || socket.write(rconPacket(id, 0, answer))), true;
      }
      if (!own.startsWith("whitelist") || (game.plugins && own === text)) return void socket.write(rconPacket(id, 0, "No")), true;
      game.ran.push(text);
      if (game.mute) return true;
      if (own === "whitelist reload" && !game.deaf) game.names = list().map(({ name }) => name);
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
  const docker = pretend({}, "127.0.0.1");
  const said: string[] = [];
  const given = { config: { dataDir }, mojang: { playerCalled, nameOf: async () => "" }, docker: { ...QUICK, lists, helper: docker.helper, rconPort: rcon.port, say: (line: string) => void said.push(line) } };
  const all = await filledApp(given);
  const { parts } = all;
  const { db } = parts;
  db.exec("UPDATE servers SET port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  for (const id of ["survival", "creative"]) await serverFiles(dataDir, id).create();
  onTestFinished(() => (parts.control.close(), parts.whitelist.close(), parts.bans.close(), parts.kicks.close(), parts.live.close()));
  const stateIs = (state: string, id = "survival") => expect.poll(() => db.prepare("SELECT state FROM servers WHERE id = ?").pluck().get(id), { timeout: 4000 }).toBe(state);
  const owner = { name: "olivia" } as never;
  return {
    ...all, db, given, docker, rcon, game, players, playerCalled, said, pathOf, stateIs,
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
    put: (entries: unknown, server?: string) => writeFileSync(pathOf(server), typeof entries === "string" ? entries : JSON.stringify(entries)),
    rows: () => db.prepare("SELECT server, uuid, name FROM whitelist ORDER BY rowid").raw().all(),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind LIKE '%listed' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
  };
}
