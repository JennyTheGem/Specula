import { setTimeout as sleep } from "node:timers/promises";
import type { ServerState } from "./docker/helper.ts";
import { DockerError, type DockerHelper } from "./dockerHelper.ts";
import { openRcon, type Rcon } from "./rcon.ts";
import { setWorldRules } from "./worldRules.ts";

/** In ms. look: how often Docker is asked whether it still runs, each second while RCON has no line. rules: until the world rules are tried again, twice as long each time. */
export const WATCH = { soon: 1000, look: 10_000, rules: 30_000, longest: 10 * 60_000 };

type Watched = {
  helper: Pick<DockerHelper, "state"> & { join(id: string): Promise<unknown> };
  id: string;
  /** Null: nobody knows it any more. */
  password: string | null;
  port: number;
  saved: Parameters<typeof setWorldRules>[1];
  say(line: string): void;
  /** The server answers and its rules were sent. Comes again each time the line was broken. */
  isUp(): void;
  /** Docker says that it stands still, null without a container. The last one. */
  ended(now: ServerState | null): void;
  times?: typeof WATCH;
};

/** Follows a container that was started until it stands still: joins its network, keeps the line to it open and sets the world rules each time that connects. After stop nothing is heard any more. setRules: they were saved, so a server with an open line gets them now. */
export function watchServer({ helper, id, password, port, saved, say, isUp, ended, times = WATCH }: Watched) {
  const closed = new AbortController();
  const { signal } = closed;
  let rcon: Rcon | null = null;
  /** Ends the wait for the next look. */
  let wake = new AbortController();
  let line = 0;
  const told = new Set<string>();
  const fail = (error: unknown) => say(`World rules of ${id}: ${String(error)}`);
  const once = (text: string) => void (told.has(text) || (told.add(text), say(text)));

  async function rules(own: Rcon) {
    const mine = ++line;
    const isOver = () => signal.aborted || mine !== line || own.state !== "connected";
    for (let pause = times.rules; ; pause = Math.min(2 * pause, times.longest)) {
      const results = await setWorldRules(own, saved);
      // The next line does it again.
      if (isOver()) return;
      isUp();
      const failed = Object.entries(results).flatMap(([key, result]) => (result === "failed" || result === "notValid" ? [key] : []));
      if (!failed.length) return;
      once(`World rules of ${id} that could not be set: ${failed.join(", ")}.${failed.includes("commandBlocks") ? " A command block may still run and change the others." : ""} Specula tries again.`);
      await sleep(pause, undefined, { signal, ref: false }).catch(() => {});
      if (isOver()) return;
    }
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
        if (state === "connected") rules(own).catch(fail);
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
          stop();
          return ended(now);
        }
        if (!rcon && now.address) await connect(now.address);
      } catch (error) {
        if (!(error instanceof DockerError)) throw error;
        // Nobody can tell right now.
        if (!signal.aborted) once(`Connect the server ${id}: ${String(error)}`);
      }
      if (signal.aborted) return;
      wake = new AbortController();
      await sleep(password === null || rcon?.state === "connected" ? times.look : times.soon, undefined, { signal: wake.signal, ref: false }).catch(() => {});
    }
  }

  function stop() {
    closed.abort();
    wake.abort();
    rcon?.close();
  }
  follow().catch((error: unknown) => say(`Watch ${id}: ${String(error)}`));
  return { stop, setRules: () => void (rcon?.state === "connected" && rules(rcon).catch(fail)) };
}
