import { setTimeout as sleep } from "node:timers/promises";
import type { ServerState } from "./docker/helper.ts";
import { DockerError, type DockerHelper } from "./dockerHelper.ts";
import { isPlayerList, readPlayerList, type Listed } from "./playerList.ts";
import { openRcon, RconError, type Rcon } from "./rcon.ts";
import { setWorldRules } from "./worldRules.ts";

/** In ms. look: how often Docker is asked whether it still runs, each second while RCON has no line or the system just took something in it for memory. players: how often the server is asked who plays. rules: until the world rules are tried again, twice as long each time. */
export const WATCH = { soon: 1000, look: 10_000, players: 10_000, rules: 30_000, longest: 10 * 60_000 };

type Watched = {
  helper: Pick<DockerHelper, "state"> & { join(id: string): Promise<unknown> };
  id: string;
  /** Null: nobody knows it any more. */
  password: string | null;
  port: number;
  saved: Parameters<typeof setWorldRules>[1];
  say(line: string): void;
  /** Who plays, with each answer that says so. What it throws comes up again with the next one. */
  plays(players: Listed[]): void;
  /** The server said who plays and its rules were sent. Comes again each time the line was broken. */
  isUp(): void;
  /** Docker says that it stands still, null without a container. The last one. outOfMemory only when that can be why. */
  ended(now: ServerState | null): void;
  times?: typeof WATCH;
};

/** A plugin such as EssentialsX can take over list, kick or gamerule. With minecraft: in front it is the game's own one. Only at the start: Paper up to 1.20.4 knows no minecraft: behind `execute in`. */
const gamesOwn = (command: string) => `minecraft:${command}`;

/** Follows a container that was started until it stands still: joins its network, keeps the line to it open, asks who plays and sets the world rules each time that connects. After stop nothing is heard any more. setRules: they were saved, so a server with an open line gets them now. spared: whether the system took something else in it for memory. line: the only one there is, for everyone who types a command, null before it was opened. ownLine: the same one for commands of Specula itself, and send is its send. */
export function watchServer({ helper, id, password, port, saved, say, plays, isUp, ended, times = WATCH }: Watched) {
  const closed = new AbortController();
  const { signal } = closed;
  let rcon: Rcon | null = null;
  /** Ends the wait for the next look, and for the next try of the rules. */
  let wake = new AbortController();
  let wakeRules = new AbortController();
  /** Ends with the line it is about. */
  let connected = new AbortController();
  /** Whether the server knows minecraft: before a command, null until it said so. Only servers with plugins do. */
  let hasPrefix: boolean | null = null;
  let setting = false;
  /** Saved again, or a new line, since the rules were begun. */
  let anew = false;
  /** Since when it says outOfMemory and runs on, and for how long it did. The game itself takes a moment to end. */
  let tookAt: number | null = null;
  let livedOn = 0;
  const spared = () => livedOn >= times.look / 2;
  const told = new Set<string>();
  const once = (text: string) => void (told.has(text) || (told.add(text), say(text)));

  /** Each command of Specula itself goes through here. */
  const send = (own: Rcon, command: string, longest?: number) => own.send(hasPrefix ? gamesOwn(command) : command, longest);
  /** The same line, for whoever wants one. */
  const ownLine = (own: Rcon): Rcon => Object.create(own, { send: { value: (command: string, longest?: number) => send(own, command, longest) } });

  async function askPlayers(own: Rcon) {
    if (hasPrefix !== null) return send(own, "list uuids");
    const answer = await own.send(gamesOwn("list uuids"));
    if (isPlayerList(answer)) return (hasPrefix = true), answer;
    const plain = await own.send("list uuids");
    hasPrefix = false;
    return plain;
  }
  /** As long as this line holds. The world rules wait for the first answer: it says how their commands are called, and that the server is there. */
  async function players(own: Rcon, { signal: line }: AbortController) {
    for (let begun = false; !line.aborted && own.state === "connected"; ) {
      const answer = await askPlayers(own).catch((error: unknown) => {
        if (error instanceof RconError) return null;
        throw error;
      });
      if (line.aborted || own.state !== "connected") return;
      if (answer !== null) {
        const listed = readPlayerList(answer);
        try {
          if (listed) plays(listed);
          else once(`Specula cannot read who plays on ${id}.`);
        } catch (error) {
          once(`Players of ${id}: ${String(error)}`);
        }
        if (!begun) void rules(own);
        begun = true;
      }
      await sleep(times.players, undefined, { signal: line, ref: false }).catch(() => {});
    }
  }

  /** One run at a time, or many saves would fill the line. It reads what is saved before each rule, and goes once more when that changed meanwhile. */
  async function rules(own: Rcon) {
    anew = true;
    wakeRules.abort();
    if (setting) return;
    setting = true;
    try {
      // The next line does it again.
      for (let pause = times.rules; !signal.aborted && own.state === "connected"; pause = Math.min(2 * pause, times.longest)) {
        if (anew) pause = times.rules;
        anew = false;
        wakeRules = new AbortController();
        const wrong = await tryRules(own).catch((error: unknown) => `World rules of ${id}: ${String(error)}`);
        if (anew || signal.aborted || own.state !== "connected") continue;
        if (wrong === null) return;
        once(wrong);
        await sleep(pause, undefined, { signal: wakeRules.signal, ref: false }).catch(() => {});
      }
    } finally {
      setting = false;
    }
  }
  /** What to say when it did not work, else null. */
  async function tryRules(own: Rcon) {
    const results = await setWorldRules({ send: (command) => send(own, command) }, saved);
    if (signal.aborted || own.state !== "connected") return null;
    isUp();
    const failed = Object.entries(results).flatMap(([key, result]) => (result === "failed" || result === "notValid" ? [key] : []));
    return failed.length ? `World rules of ${id} that could not be set: ${failed.join(", ")}.${failed.includes("commandBlocks") ? " A command block may still run and change the others." : ""} Specula tries again.` : null;
  }

  async function connect(host: string) {
    if (password === null) {
      once(`The RCON password of ${id} is gone, so Specula cannot talk to it. Stop it and start it again.`);
      // Or nobody could stop it.
      return isUp();
    }
    await helper.join(id);
    if (signal.aborted || rcon) return;
    const own: Rcon = openRcon({
      host,
      port,
      password,
      starts: true,
      onState(state) {
        connected.abort();
        if (state === "connected") void players(own, (connected = new AbortController()));
        // It can be because the server ended.
        else wake.abort();
      },
    });
    rcon = own;
  }

  async function follow() {
    while (!signal.aborted) {
      try {
        const now = await helper.state(id);
        if (signal.aborted) return;
        if (!now?.running) {
          ended(now && spared() ? { ...now, outOfMemory: false } : now);
          return stop();
        }
        if (now.outOfMemory) livedOn = performance.now() - (tookAt ??= performance.now());
        if (!rcon && now.address) await connect(now.address);
      } catch (error) {
        // Nobody can tell right now, or it could not be written.
        if (!signal.aborted) once(`${error instanceof DockerError ? "Connect the server" : "Watch"} ${id}: ${String(error)}`);
      }
      if (signal.aborted) return;
      wake = new AbortController();
      // Whether it runs on after that has to be known soon.
      const unsure = tookAt !== null && !spared();
      await sleep(!unsure && (password === null || rcon?.state === "connected") ? times.look : times.soon, undefined, { signal: wake.signal, ref: false }).catch(() => {});
    }
  }

  function stop() {
    closed.abort();
    wake.abort();
    wakeRules.abort();
    connected.abort();
    rcon?.close();
  }
  void follow();
  return { stop, spared, line: () => rcon, ownLine: () => rcon && ownLine(rcon), setRules: () => void (rcon?.state === "connected" && hasPrefix !== null && rules(rcon)) };
}
