import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, vi } from "vitest";
import { RULE_KEYS, RULES } from "../../shared/gameRules.ts";
import type { Server } from "../../shared/server.ts";
import type { Disk } from "./disk.ts";
import { serverFiles } from "./serverFiles.ts";
import { filledApp } from "./testAccounts.ts";
import { pretend } from "./testHelper.ts";
import { fakeRcon, rconPacket } from "./testRcon.ts";
import { testFolder, testParts } from "./testParts.ts";

export const QUICK = { comeBack: { look: 5, most: 200, gap: 20 }, again: { first: 5, longest: 20 }, longestLook: 200, room: { answer: 200, read: 5 }, watch: { soon: 5, look: 20, players: 60_000, rules: 20, longest: 40 } };
/** For what is about the wait of begin() for each server: a slow computer must not use it up. */
export const PATIENT = { comeBack: { ...QUICK.comeBack, most: 60_000 } };
export const POWER = (action: string, id = "survival") => ["POST", `/api/servers/${id}/${action}`] as const;
export const BUSY = [503, { error: "busy" }];
export const FULL = "CREATE TRIGGER isFull BEFORE UPDATE ON servers BEGIN SELECT RAISE(ABORT, 'disk full'); END";
type Docker = ReturnType<typeof pretend>;

/** The filled app with a pretended Docker, whose server answers over a real line with the password of its own file. stuck: world rules that keep their value, mute: it does not answer. */
export async function powered({ containers = {}, silent = false, disk, docker: more = {}, steady = () => performance.now() }: { containers?: Record<string, boolean>; silent?: boolean; disk?: Disk; docker?: object; steady?: () => number } = {}) {
  const dataDir = testFolder();
  const file = (name: string, id = "survival") => readFileSync(join(dataDir, "servers", id, name), "utf8");
  const rules = new Map(RULE_KEYS.map((key) => [RULES[key].renamed, "x"]));
  const stuck = new Set<string>();
  const ran: string[] = [];
  const mute = { on: silent };
  /** How long it takes for an answer. */
  const pause = { ms: 0 };
  const game = await fakeRcon({
    instead(socket, { id, type, text }) {
      if (mute.on) return void socket.destroy(), true;
      if (type === 3) return socket.write(rconPacket(["survival", "creative"].some((server) => existsSync(join(dataDir, "servers", server, "server.properties")) && file("server.properties", server).includes(`rcon.password=${text}\n`)) ? id : -1, 2, "")), true;
      ran.push(text);
      const [, name = "", value] = /gamerule (\w+)(?: (\S+))?$/.exec(text) ?? [];
      if (value && !stuck.has(name)) rules.set(name, value);
      const answer = rconPacket(id, 0, text === "list uuids" ? "There are 0 of a max of 20 players online: " : rules.has(name) ? `Gamerule ${name} is ${value ? "now" : "currently"} set to: ${rules.get(name) === "x" ? "true" : rules.get(name)}` : `No game rule called '${name}' is available`);
      if (pause.ms) setTimeout(() => socket.write(answer), pause.ms);
      else socket.write(answer);
      return true;
    },
  });
  onTestFinished(() => game.close());
  const docker = pretend(containers, "127.0.0.1");
  const said: string[] = [];
  const follow = vi.fn();
  const logs = { follow, write() {}, stop: vi.fn(), forget: vi.fn(), flush() {}, tail: () => [], close() {} };
  const given = { config: { dataDir }, steady, logs, disk, docker: { ...QUICK, pause: 5, tries: 1, helper: docker.helper, rconPort: game.port, say: (line: string) => void said.push(line), ...more } };
  const all = await filledApp(given);
  const { parts } = all;
  parts.db.exec("UPDATE servers SET port = 25570, loader = '0.20.1', installer = '2.0.1' WHERE id = 'survival'; UPDATE servers SET port = 25571, loader = '0.20.1', installer = '2.0.1' WHERE id = 'creative'; INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  for (const id of ["survival", "creative"]) await serverFiles(dataDir, id).create();
  onTestFinished(() => parts.control.close());
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    return page;
  };
  const now = (id = "survival") => parts.db.prepare<[string], [string, number, string | null]>("SELECT state, shouldRun, trouble FROM servers WHERE id = ?").raw().get(id)!;
  /** Specula starts again with the same database and data. */
  const again = async (more: { disk?: Disk } = {}) => {
    parts.control.close();
    const next = testParts({ ...given, db: parts.db, ...more });
    onTestFinished(() => next.control.close());
    docker.asked.length = 0;
    return next;
  };
  return {
    ...all, given, again, docker, game, rules, stuck, ran, mute, pause, said, follow, logs, file, dataDir, as, now,
    log: () => parts.db.prepare("SELECT kind, name, details FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all().map((one) => (one as string[]).filter((part) => part !== "{}").join(" ")),
    until: (state: string, id?: string) => expect.poll(() => now(id)[0]).toBe(state),
  };
}
export const states = (events: object[]) => events.flatMap((event) => ("server" in event && (event.server as Server).id === "survival" ? [[(event.server as Server).state, (event.server as Server).trouble]] : []));
export const changes = ({ asked }: Docker) => asked.filter((call) => !/^(state|join|list)| old$/.test(call));
