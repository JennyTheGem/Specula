import { ACTIONS, chatLines, checkAnnounce, gameText, isWait, MAX_MESSAGE, plain, STANDARD, type Announce, type Countdown, type PlannedAction } from "../countdown";
import type { Server } from "./types";

type Hands = {
  set: (id: string, countdown: Countdown | null) => void;
  /** Writes in the game's chat. */
  say: (id: string, text: string) => void;
  run: (id: string, action: PlannedAction) => Promise<void>;
};

/** Countdowns before a restart, a stop or a backup, and what each server says in them. */
export function createCountdowns({ set, say, run }: Hands) {
  const settings = new Map<string, Announce>();
  const running = new Map<string, { announce: Announce; timers: ReturnType<typeof setTimeout>[] }>();

  const announce = (id: string) => settings.get(id) ?? STANDARD;
  /** No more messages. Nobody is told. */
  const end = (id: string) => {
    running.get(id)?.timers.forEach(clearTimeout);
    running.delete(id);
  };

  return {
    announce,
    saveAnnounce: (id: string, values: Announce) => void settings.set(id, checkAnnounce(values)),
    plan({ id, name, state, countdown }: Server, action: PlannedAction, seconds: number, message: string) {
      if (!ACTIONS.includes(action) || !isWait(seconds)) throw new Error("A countdown takes 1 second to 30 minutes");
      if (state !== "online") throw new Error(`${name} is not running`);
      if (countdown) throw new Error(`${name} has a countdown already`);
      const texts = announce(id);
      const lines = chatLines(texts, action, seconds, message);
      set(id, { action, until: Date.now() + seconds * 1000, message: plain(message, MAX_MESSAGE) });
      for (const { text } of lines.filter((l) => l.left === seconds)) say(id, text);
      const timers = lines.filter((l) => l.left < seconds).map(({ left, text }) => setTimeout(() => say(id, text), (seconds - left) * 1000));
      const last = setTimeout(() => {
        end(id);
        set(id, null);
        run(id, action).catch(() => {});
      }, seconds * 1000);
      running.set(id, { announce: texts, timers: [...timers, last] });
    },
    cancel({ id, name, countdown }: Server) {
      const texts = running.get(id)?.announce;
      if (!countdown || !texts) throw new Error(`${name} has no countdown`);
      end(id);
      set(id, null);
      say(id, gameText(texts, "cancelled", countdown.action));
    },
    end,
    /** The server is gone. */
    forget(id: string) {
      end(id);
      settings.delete(id);
    },
  };
}
