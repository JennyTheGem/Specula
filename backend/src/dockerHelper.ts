import { request, type IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { Readable } from "node:stream";
import type { ServerList, ServerState, Stats } from "./docker/helper.ts";
import { PROBLEMS, type Problem } from "./docker/problems.ts";
import type { Wanted } from "./docker/template.ts";
import { isServerId } from "../../shared/newServer.ts";

/** In bytes. */
const MOST = 1024 * 1024;
/** In ms. The helper gives up a little earlier, so its own answer comes first. */
const LIMITS = { look: 70_000, stats: 10_000, change: 5 * 60_000, create: 40 * 60_000 };

/** noHelper: it does not answer. late: not in time, and nobody knows whether it was done. answer: it sent something that makes no sense. */
export type DockerProblem = Problem | "noHelper" | "late" | "answer";
export class DockerError extends Error {
  readonly problem: DockerProblem;
  /** The value the helper refused. */
  readonly field: string | null;
  constructor(problem: DockerProblem, field: string | null = null) {
    super(`Docker helper: ${problem}${field ? ` (${field})` : ""}`);
    this.name = "DockerError";
    this.problem = problem;
    this.field = field;
  }
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isText = (value: unknown): value is string => typeof value === "string" && value.length <= 100;
const orNull = (is: (value: unknown) => boolean, value: unknown) => value === null || is(value);

const isDone = (value: unknown): value is object => isFields(value);
const isWanted = (value: unknown): value is Wanted =>
  isFields(value) && isServerId(value.id) && [value.type, value.version].every(isText) && [value.loader, value.installer].every((one) => orNull(isText, one)) && typeof value.map === "boolean" && isCount(value.memory) && orNull(isCount, value.cpu) && isCount(value.port);
const isState = (value: unknown): value is ServerState =>
  isFields(value) &&
  [value.running, value.outOfMemory, value.outdated].every((one) => typeof one === "boolean") &&
  orNull(isCount, value.since) &&
  orNull(isCount, value.exitCode) &&
  orNull(isText, value.template) &&
  orNull((one) => isText(one) && isIP(one) !== 0, value.address) &&
  orNull(isWanted, value.wanted);
const isStats = (value: unknown): value is Stats => isFields(value) && isFields(value.memory) && [value.memory.used, value.memory.limit, value.cpu].every(isCount);
const isList = (value: unknown): value is ServerList =>
  isFields(value) &&
  Array.isArray(value.servers) &&
  value.servers.every((one) => isFields(one) && isServerId(one.id) && typeof one.running === "boolean") &&
  isFields(value.docker) &&
  isText(value.docker.version) &&
  typeof value.docker.old === "boolean" &&
  Array.isArray(value.images) &&
  value.images.every(isCount);

export type DockerHelper = ReturnType<typeof openDockerHelper>;

/** The backend's way to its Minecraft servers. It has no other one to Docker. Every call fails with a DockerError only. Tests give shorter limits. */
export function openDockerHelper(socketPath: string, limits = LIMITS) {
  function send(name: string, body: object, signal: AbortSignal): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const text = JSON.stringify(body);
      const headers = { host: "helper", connection: "close", "content-type": "application/json", "content-length": Buffer.byteLength(text) };
      const call = request({ socketPath, method: "POST", path: `/${name}`, headers, agent: false, signal }, resolve);
      // After a status of 101 node only closes, without an error.
      for (const end of ["error", "close"]) call.on(end, () => reject(new DockerError(signal.aborted ? "late" : "noHelper")));
      call.end(text);
    });
  }
  async function read(answer: IncomingMessage, signal: AbortSignal): Promise<unknown> {
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for await (const part of answer as AsyncIterable<Buffer>) {
        size += part.length;
        if (size > MOST) throw new DockerError("answer");
        parts.push(part);
      }
    } catch (error) {
      throw error instanceof DockerError ? error : new DockerError(signal.aborted ? "late" : "noHelper");
    }
    try {
      return JSON.parse(Buffer.concat(parts).toString("utf8"));
    } catch {
      throw new DockerError("answer");
    }
  }
  function refusal(body: unknown) {
    if (!isFields(body) || typeof body.problem !== "string" || !Object.hasOwn(PROBLEMS, body.problem)) return new DockerError("answer");
    return new DockerError(body.problem as Problem, isText(body.field) ? body.field : null);
  }
  async function ask<T>(name: string, body: object, is: (value: unknown) => value is T, longest: number): Promise<T> {
    const signal = AbortSignal.timeout(longest);
    const answer = await send(name, body, signal);
    const given = await read(answer, signal);
    if (answer.statusCode !== 200) throw refusal(given);
    if (!is(given)) throw new DockerError("answer");
    return given;
  }
  const change = async (name: string, body: object, longest = limits.change) => void (await ask(name, body, isDone, longest));

  return {
    /** Makes container and network, and loads the image first when it is missing, which takes minutes. It does not start it. Mojang's terms have to be accepted before. exists while state is null: a half made one is left, remove takes it away. */
    create: ({ id, type, version, loader, installer, map, memory, cpu, port }: Wanted) => change("create", { id, type, version, loader, installer, map, memory, cpu, port }, limits.create),
    /**
     * Fails with outdated when today's template is another one or its network is gone: remove it and create it again. One that runs already is fine.
     * Before each start the backend has to see with lstat that servers/<id> is a real folder: Docker follows a link that stays inside the volume, and the helper cannot see it.
     */
    start: (id: string) => change("start", { id }),
    /** Comes back once it stands still, up to 190 seconds later. */
    stop: (id: string) => change("stop", { id }),
    /** Container and network of one that stands still, never its data. */
    remove: (id: string) => change("remove", { id }),
    /** Puts the backend into the server's network, or RCON finds no way. Needed again after every new container of the backend. */
    join: (id: string) => change("join", { id }),
    /** Null when there is no container of ours for it. */
    async state(id: string): Promise<ServerState | null> {
      try {
        return await ask("state", { id }, isState, limits.look);
      } catch (error) {
        if (error instanceof DockerError && error.problem === "missing") return null;
        throw error;
      }
    },
    stats: (id: string) => ask("stats", { id }, isStats, limits.stats),
    list: () => ask("list", {}, isList, limits.look),
    /** The raw bytes of the log, each line with Docker's time in front. Strangers wrote them: readLines makes them safe before anyone sees them. Destroy it to end it. It fails when the log breaks off. */
    async logs(id: string, from: { tail: number } | { since: number }, follow: boolean): Promise<Readable> {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), limits.look);
      try {
        const answer = await send("logs", { id, tail: "tail" in from ? from.tail : null, since: "since" in from ? from.since : null, follow }, stop.signal);
        if (answer.statusCode !== 200) throw refusal(await read(answer, stop.signal));
        return answer;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
