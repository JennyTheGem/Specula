import type { Server, ServerEvent, ServerState } from "../../shared/server.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { DockerError, openDockerHelper, type DockerHelper } from "./dockerHelper.ts";
import { LOOK } from "./live.ts";
import type { Clock } from "./parts.ts";

/** So many looks long the last numbers count without a new answer, also while nobody looks. */
export const MISSES = 3;
const GB = 2 ** 30;
const RUNS: ServerState[] = ["starting", "online"];

/** One server from its start to its end. memory in GB, cpu in percent. at: when Docker answered last. */
type Run = { memory: number; cpu: number; at: number };
/** Those of these servers that someone with an open page can see. */
type Seen = (ids: string[]) => string[];

export type Usage = ReturnType<typeof createUsage>;

/** What each running server really uses, only in memory. Docker is asked only about those that someone looks at. */
export function createUsage({ config, db, steady }: { config: Config; db: Db; steady: Clock }, send: (event: ServerEvent) => void, helper: Pick<DockerHelper, "stats"> | null = config.helperSocket === null ? null : openDockerHelper(config.helperSocket)) {
  const running = db.prepare<[], string>(`SELECT id FROM servers WHERE state IN (${RUNS.map((state) => `'${state}'`).join(", ")}) AND removedAt IS NULL`).pluck();
  const runs = new Map<string, Run>();
  const asking = new Set<string>();
  const isOld = (run: Run) => steady() - run.at > MISSES * LOOK;

  function put(serverId: string, run: Run, memory: number, cpu: number) {
    if (run.memory === memory && run.cpu === cpu) return;
    Object.assign(run, { memory, cpu });
    send({ type: "usage", serverId, memory, cpu });
  }
  async function ask(id: string, run: Run) {
    if (asking.has(id)) return;
    asking.add(id);
    try {
      const { memory, cpu } = await helper!.stats(id);
      // It ended meanwhile, and can run again already.
      if (runs.get(id) !== run) return;
      // A page may have got 0 meanwhile, so an equal number goes out again.
      if (isOld(run)) Object.assign(run, { memory: 0, cpu: 0 });
      run.at = steady();
      put(id, run, Math.round((memory.used / GB) * 10) / 10, Math.round(cpu));
    } catch (error) {
      // The log of the helper says why Docker did not answer.
      if (!(error instanceof DockerError)) process.emitWarning(error instanceof Error ? error : String(error));
    } finally {
      asking.delete(id);
    }
  }
  /** When a page opened, and every 5 seconds while one is open. */
  function measure(seen: Seen) {
    if (!helper) return;
    for (const id of seen(running.all())) {
      const run = runs.get(id) ?? { memory: 0, cpu: 0, at: steady() };
      runs.set(id, run);
      if (isOld(run)) put(id, run, 0, 0);
      void ask(id, run);
    }
  }

  return {
    /** Gets every server on its way to the pages and adds the numbers. One that does not run loses them, so an answer that comes late finds nothing. */
    fill(server: Server): Server {
      if (!RUNS.includes(server.state)) runs.delete(server.id);
      const run = runs.get(server.id);
      return run && !isOld(run) ? { ...server, memory: { ...server.memory, used: run.memory }, cpu: run.cpu } : server;
    },
    measure,
  };
}
