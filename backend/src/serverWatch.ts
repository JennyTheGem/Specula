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

/** Follows a container that was started until it stands still: joins its network, keeps the line to it open and sets the world rules each time that connects. After stop nothing is heard any more. setRules: they were saved, so a server with an open line gets them now. line: the only one there is, for everyone who has a command, null before it was opened. */
export function watchServer({ helper, id, password, port, saved, say, isUp, ended, times = WATCH }: Watched) {
  const closed = new AbortController();
  const { signal } = closed;
  let rcon: Rcon | null = null;
  /** Ends the wait for the next look, and for the next try of the rules. */
  let wake = new AbortController();
  let wakeRules = new AbortController();
  let setting = false;
  /** Saved again, or a new line, since the rules were begun. */
  let anew = false;
  const told = new Set<string>();
  const once = (text: string) => void (told.has(text) || (told.add(text), say(text)));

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
    const results = await setWorldRules(own, saved);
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
        if (state === "connected") void rules(own);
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
          ended(now);
          return stop();
        }
        if (!rcon && now.address) await connect(now.address);
      } catch (error) {
        // Nobody can tell right now, or it could not be written.
        if (!signal.aborted) once(`${error instanceof DockerError ? "Connect the server" : "Watch"} ${id}: ${String(error)}`);
      }
      if (signal.aborted) return;
      wake = new AbortController();
      await sleep(password === null || rcon?.state === "connected" ? times.look : times.soon, undefined, { signal: wake.signal, ref: false }).catch(() => {});
    }
  }

  function stop() {
    closed.abort();
    wake.abort();
    wakeRules.abort();
    rcon?.close();
  }
  void follow();
  return { stop, line: () => rcon, setRules: () => void (rcon?.state === "connected" && rules(rcon)) };
}
