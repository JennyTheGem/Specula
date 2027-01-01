import { setTimeout as sleep } from "node:timers/promises";
import type { Account } from "../../shared/contract.ts";
import { isSetUp } from "./auth/gate.ts";
import type { ServerList } from "./docker/helper.ts";
import { DockerError, openDockerHelper, type DockerHelper } from "./dockerHelper.ts";
import { forgetServer } from "./forgetServer.ts";
import { greetHelper } from "./greetHelper.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";

/** What this file asks of the Docker helper. */
type Helper = Pick<DockerHelper, "list" | "state"> & Record<"stop" | "remove" | "join", (id: string) => Promise<unknown>>;
/** Tests give their own helper and shorter times. say writes one line into the log of the process. */
export type ControlOptions = { helper?: Helper | null; say?: (line: string) => void; longestLook?: number; pause?: number; tries?: number };

export type ServerControl = ReturnType<typeof createServerControl>;

/** Everything that happens to a server's container goes through here, nobody else calls the Docker helper. A server without a container is normal: its first start makes it. */
export function createServerControl(
  { config, db, clock, sessions, live, log, logs, bot }: Pick<Parts, "config" | "db" | "clock" | "sessions" | "live" | "log" | "logs" | "bot">,
  { helper = config.helperSocket === null ? null : openDockerHelper(config.helperSocket), say = console.log, longestLook = 20_000, pause = 10_000, tries }: ControlOptions = {},
) {
  const row = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL");
  const isThere = (id: string) => row.get(id) !== undefined;

  const closed = new AbortController();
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

  /** Container and network of a removed server. False: there was nothing any more. Throws a DockerError. */
  async function takeAway(id: string) {
    try {
      await helper?.remove(id);
      return true;
    } catch (error) {
      if (error instanceof DockerError && error.problem === "missing") return false;
      throw error;
    }
  }

  /** Compares what Docker has with the servers there are. Before the setup is done nothing goes: without a database nobody can tell whose containers they are. */
  async function compare({ servers }: ServerList) {
    if (!isSetUp({ db })) return;
    /** One that fails keeps no other one from its turn. */
    const attempt = (id: string, what: string, work: () => Promise<unknown>) =>
      work().catch((error: unknown) => {
        // Someone is removing it right now.
        if (!(error instanceof Refusal && error.code === "busy")) say(`${what} ${id}: ${String(error)}`);
      });
    const each = servers.map(({ id, running }) => {
      if (isThere(id)) return running && attempt(id, "Connect the server", () => helper!.join(id));
      return attempt(id, "Take away the container of no server,", () =>
        alone(id, async () => {
          if (running) await helper!.stop(id);
          // Someone can have removed it since the list came.
          if (await takeAway(id)) log.add("server", { kind: "containerRemoved" }, id);
        }),
      );
    });
    // Of a removal that broke off halfway only the network is left, which is not in the list. One after the other, they become many.
    const rest = db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NOT NULL").pluck().all().filter((id) => !servers.some((one) => one.id === id));
    const networks = async () => {
      for (const id of rest) if (!closed.signal.aborted) await attempt(id, "Take away the network of the removed server", () => alone(id, () => takeAway(id)));
    };
    await Promise.all([...each, networks()]);
  }

  return {
    /** At each start, in the background: one line in the log about the helper, then compare. It can come minutes later: it is asked again and again, with a new line only when the answer is another one. */
    async begin() {
      if (!helper) return;
      let said = "";
      for (let first = true; !closed.signal.aborted; first = false) {
        const { line, found } = await greetHelper(helper, first ? { tries } : { tries: 1 });
        if (closed.signal.aborted) return;
        if (line !== said) say((said = line));
        if (found) return compare(found);
        await sleep(pause, undefined, { signal: closed.signal, ref: false }).catch(() => {});
      }
    },
    /** Nothing new begins any more. */
    close: () => closed.abort(),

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
            // Before the pages hear it, so no line comes after. A removal that fails keeps them.
            sessions.after(() => logs.forget(id));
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
