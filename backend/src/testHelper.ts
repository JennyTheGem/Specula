import type { Java } from "../../shared/minecraftVersions.ts";
import type { ServerState } from "./docker/helper.ts";
import type { Wanted } from "./docker/template.ts";
import { DockerError, type DockerProblem } from "./dockerHelper.ts";

/** Stands in for the Docker helper. containers: whether each one runs. fail makes a call fail, and hold makes it wait for the function it returns. */
export function pretend(containers: Record<string, boolean> = {}, address: string | null = null) {
  const there = new Map(Object.entries(containers));
  /** What it was made from, and what state says beside that. */
  const made = new Map<string, Wanted>();
  const says = new Map<string, Partial<ServerState>>();
  /** The exit code a stop ends with, when not 0. */
  const stops = new Map<string, number>();
  const asked: string[] = [];
  /** Each Java whose image is loaded. */
  const images = new Set<Java>([8, 17, 21, 25]);
  /** Who was measured, and with what. */
  const measured: string[] = [];
  const uses = { memory: 1.26 * 2 ** 30, cpu: 12.4 };
  const failing = new Map<string, DockerError>();
  const held = new Map<string, Promise<void>>();
  const call = async (name: string, id = "") => {
    asked.push(`${name} ${id}`.trim());
    await held.get(name);
    const error = failing.get(`${name} ${id}`) ?? failing.get(name);
    if (error) throw error;
  };
  /** From one state into the next, as Docker does it. */
  const turn = (id: string, running: boolean, exitCode: number | null, outOfMemory = false) => {
    there.set(id, running);
    says.set(id, { ...says.get(id), exitCode, outOfMemory });
  };
  return {
    there,
    made,
    says,
    stops,
    asked,
    images,
    measured,
    uses,
    fail: (what: string, problem: DockerProblem | null, field?: string) => void (problem ? failing.set(what, new DockerError(problem, field)) : failing.delete(what)),
    hold(name: string) {
      let go = () => {};
      held.set(name, new Promise((resolve) => (go = resolve)));
      return () => (held.delete(name), go());
    },
    /** It ends by itself. */
    end: (id: string, exitCode = 0, outOfMemory = false) => turn(id, false, exitCode, outOfMemory),
    helper: {
      async list() {
        await call("list");
        return { servers: [...there].map(([id, running]) => ({ id, running })), docker: { version: "29.10.1", old: false }, images: [...images] };
      },
      async state(id: string): Promise<ServerState | null> {
        await call("state", id);
        const running = there.get(id);
        return running === undefined ? null : { running, since: null, exitCode: null, outOfMemory: false, address: running ? address : null, template: null, outdated: false, wanted: made.get(id) ?? null, ...says.get(id) };
      },
      async create(wanted: Wanted) {
        await call("create", wanted.id);
        if (there.has(wanted.id)) throw new DockerError("exists");
        there.set(wanted.id, false);
        made.set(wanted.id, wanted);
      },
      async start(id: string) {
        await call("start", id);
        if (!there.has(id)) throw new DockerError("missing");
        turn(id, true, null);
      },
      async stop(id: string) {
        await call("stop", id);
        if (!there.has(id)) throw new DockerError("missing");
        if (there.get(id)) turn(id, false, stops.get(id) ?? 0, says.get(id)?.outOfMemory);
      },
      async stats(id: string) {
        measured.push(id);
        const { memory: used, cpu } = uses;
        await held.get("stats");
        const error = failing.get(`stats ${id}`) ?? failing.get("stats");
        if (error) throw error;
        return { memory: { used, limit: 4 * 2 ** 30 }, cpu };
      },
      join: (id: string) => call("join", id),
      logs: () => Promise.reject(new DockerError("missing")),
      async remove(id: string) {
        await call("remove", id);
        if (there.get(id)) throw new DockerError("runs");
        says.delete(id);
        made.delete(id);
        if (!there.delete(id)) throw new DockerError("missing");
      },
    },
  };
}
