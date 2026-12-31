import type { Account } from "../../shared/contract.ts";
import { DockerError, openDockerHelper, type DockerHelper } from "./dockerHelper.ts";
import { forgetServer } from "./forgetServer.ts";
import { greetHelper } from "./greetHelper.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";

/** What this file asks of the Docker helper. */
type Helper = Pick<DockerHelper, "list" | "state"> & Record<"remove", (id: string) => Promise<unknown>>;
/** Tests give their own helper and shorter times. say writes one line into the log of the process. */
export type ControlOptions = { helper?: Helper | null; say?: (line: string) => void; longestLook?: number };

export type ServerControl = ReturnType<typeof createServerControl>;

/** Everything that happens to a server's container goes through here, nobody else calls the Docker helper. A server without a container is normal: its first start makes it. */
export function createServerControl(
  { config, db, clock, sessions, live, log, bot }: Pick<Parts, "config" | "db" | "clock" | "sessions" | "live" | "log" | "bot">,
  { helper = config.helperSocket === null ? null : openDockerHelper(config.helperSocket), say = console.log, longestLook = 20_000 }: ControlOptions = {},
) {
  const row = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL");
  const isThere = (id: string) => row.get(id) !== undefined;

  const busy = new Set<string>();
  /** One action at a time for each server, a second one is refused. Start, stop, restart, backup and restore belong in here too. Read the state again after every await. */
  async function alone<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(id)) throw new Refusal("busy");
    busy.add(id);
    try {
      return await work();
    } finally {
      busy.delete(id);
    }
  }

  /** Throws noDocker when nobody can tell. Without a helper there are no containers. The page waits half a minute, so it hears of a slow Docker before. */
  async function isRunning(id: string): Promise<boolean> {
    if (!helper) return false;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new DockerError("late")), longestLook)));
    try {
      return (await Promise.race([helper.state(id), late]))?.running ?? false;
    } catch (error) {
      throw error instanceof DockerError ? new Refusal("noDocker") : error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Container and network of a removed server. Throws a DockerError. */
  async function takeAway(id: string) {
    await helper?.remove(id).catch((error: unknown) => {
      if (!(error instanceof DockerError && error.problem === "missing")) throw error;
    });
  }

  return {
    /** Tells the log whether the helper is there. */
    async begin() {
      if (helper) say(await greetHelper(helper));
    },

    /** Removes a server that stands still. ask says who wants it and throws when they may not, it is called again in the change. Comes back once nobody sees the server any more, its container goes right after. When that fails the next start does it. */
    remove(id: string, ask: (how?: { confirmed: true }) => Account): Promise<void> {
      return new Promise((resolve, reject) => {
        sessions.change(() => {
          ask();
          if (!isThere(id)) throw new Refusal("unknown");
        });
        const work = async () => {
          if (await isRunning(id)) throw new Refusal("running");
          sessions.change(() => {
            // The password last, so that nobody types it for nothing.
            const me = ask({ confirmed: true });
            live.removed(id);
            log.add(me, { kind: "serverRemoved" }, id);
            forgetServer(db, id, clock());
            // Its Discord server is free again.
            bot.changed();
            // Their roles there are gone.
            live.send({ type: "accounts" });
          });
          resolve();
          await takeAway(id).catch((error: unknown) => say(`The container of the removed server ${id} is still there, the next start of Specula takes it away. ${String(error)}.`));
        };
        alone(id, work).catch(reject);
      });
    },
  };
}
