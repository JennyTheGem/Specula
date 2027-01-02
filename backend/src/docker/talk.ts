import { request, type IncomingMessage } from "node:http";
import { HelperProblem, type Problem } from "./problems.ts";

/** Docker 26 and newer speak it, and it is the first one with Subpath. 28 and 29 do too. */
const API = "/v1.45";
/** In bytes. */
const MOST = 4 * 1024 * 1024;
/** In ms. normal: for a whole answer, or for the beginning of a stream. */
const LIMITS = { normal: 30_000 };

/** What Docker says in words only. Its text can hold anything, so it never leaves this file, only our own sentence does. */
const KNOWN: [kind: string, says: RegExp, why: string, problem: Problem][] = [
  ["port", /port is already allocated|address already in use|ports are not available|failed to bind (host )?port/i, "another program has the port", "port"],
  ["folder", /cannot access path|escapes the base directory|error mounting .*not a directory/i, "the folder of the server is missing, or it is a file or a link that leads out of the volume", "folder"],
  ["space", /no space left on device/i, "the disk is full", "failed"],
  ["networks", /address pools have been fully subnetted|could not find an available.*address pool/i, "Docker has no address range left for another network", "failed"],
  ["cores", /range of CPUs is from/i, "this machine has fewer cores", "failed"],
  ["limit", /toomanyrequests|rate limit/i, "the registry allows no more downloads for now", "image"],
  ["joined", /already exists in network/i, "it is in that network", "failed"],
  ["old", /client version \S+ is too new/i, "it is older than Docker 26, update it", "old"],
  ["running", /is running|is not stopped|is paused/i, "it runs", "runs"],
];

/** Docker did not do it. status: null when it gave no whole answer. */
export class DockerProblem extends HelperProblem {
  readonly status: number | null;
  readonly kind: string | null;
  constructor(problem: Problem, why: string, status: number | null = null, kind: string | null = null) {
    super(problem, why);
    this.status = status;
    this.kind = kind;
  }
}

function problemOf(what: string, status: number, text: string) {
  const known = KNOWN.find(([, says]) => says.test(text.slice(0, 4000)));
  const why = `${what}: Docker answered ${status}, ${known?.[2] ?? "its own log says why"}`;
  return new DockerProblem(known?.[3] ?? "failed", why, status, known?.[0] ?? null);
}

export type Docker = ReturnType<typeof openDocker>;

/** Docker behind its socket, a path or a named pipe. Everything it fails with is a DockerProblem. Tests give a shorter limit. */
export function openDocker(socketPath: string, { normal } = LIMITS) {
  /** what: the words for the log. path comes from this folder only, with everything else in it encoded. */
  function send(what: string, method: string, path: string, body: unknown, signal: AbortSignal): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const text = body === undefined ? "" : JSON.stringify(body);
      const headers = { host: "docker", connection: "close", ...(text && { "content-type": "application/json", "content-length": Buffer.byteLength(text) }) };
      const call = request({ socketPath, method, path, headers, agent: false, signal }, resolve);
      // After a status of 101 node only closes, without an error.
      for (const end of ["error", "close"]) call.on(end, () => reject(new DockerProblem("docker", `${what}: Docker does not answer`)));
      call.end(text);
    });
  }

  async function read(what: string, answer: IncomingMessage) {
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for await (const part of answer as AsyncIterable<Buffer>) {
        size += part.length;
        if (size > MOST) throw new DockerProblem("failed", `${what}: Docker's answer is too big`);
        parts.push(part);
      }
    } catch (error) {
      throw error instanceof DockerProblem ? error : new DockerProblem("docker", `${what}: Docker's answer broke off`);
    }
    return Buffer.concat(parts).toString("utf8");
  }

  function parse(what: string, text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      // The error of JSON.parse has a piece of the text in it.
      throw new DockerProblem("failed", `${what}: Docker's answer makes no sense`);
    }
  }

  async function ask(what: string, method: "GET" | "POST" | "DELETE", path: string, { body, longest = normal, version = API }: { body?: unknown; longest?: number; version?: string } = {}): Promise<unknown> {
    const answer = await send(what, method, version + path, body, AbortSignal.timeout(longest));
    const text = await read(what, answer);
    const status = answer.statusCode ?? 0;
    if (status === 204 || status === 304) return null;
    if (status < 200 || status > 299) throw problemOf(what, status, text);
    return text.trim() ? parse(what, text) : null;
  }

  return {
    ask,
    /** The same, but null when Docker does not know it. */
    async find(what: string, path: string, longest = normal): Promise<unknown> {
      try {
        const answer = await ask(what, "GET", path, { longest });
        if (answer === null) throw new DockerProblem("failed", `${what}: Docker's answer is empty`);
        return answer;
      } catch (error) {
        if (error instanceof DockerProblem && error.status === 404) return null;
        throw error;
      }
    },
    /** Without a version in the address every Docker answers it. */
    version: () => ask("version", "GET", "/version", { version: "" }),
    /** Ends when Docker does. Whether the image is there now has to be asked. Returns our words for what went wrong, as far as known. */
    async pull(name: string, digest: string, longest: number): Promise<string | null> {
      const path = `${API}/images/create?fromImage=${encodeURIComponent(name)}&tag=${encodeURIComponent(digest)}`;
      const answer = await send("load the image", "POST", path, undefined, AbortSignal.timeout(longest));
      let end = "";
      try {
        for await (const part of answer as AsyncIterable<Buffer>) end = (end + part.toString("latin1").slice(-4000)).slice(-4000);
      } catch {
        return "the download broke off or took too long";
      }
      return KNOWN.find(([, says]) => says.test(end))?.[2] ?? null;
    },
    /** A stream that goes on for as long as it is read. Only its beginning has a time limit. */
    async stream(what: string, path: string): Promise<IncomingMessage> {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), normal);
      try {
        const answer = await send(what, "GET", API + path, undefined, stop.signal);
        if (answer.statusCode !== 200) throw problemOf(what, answer.statusCode ?? 0, await read(what, answer));
        return answer;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
