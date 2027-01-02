import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { IMAGES, type Java } from "../../../shared/minecraftVersions.ts";
import { isServerId } from "../../../shared/newServer.ts";
import { fields, idOf, isOurs, listOf, maybe, numberOf, runsOf, statsOf, versionOf, type Runs, type Stats, type Version } from "./answers.ts";
import { unframe } from "./frames.ts";
import { HelperProblem, PROBLEMS } from "./problems.ts";
import type { Settings } from "./settings.ts";
import { DockerProblem, openDocker } from "./talk.ts";
import { buildTemplate, fieldsOf, imageOf, LABELS, nameOf, readLabels, readWanted, volumeOf, type Wanted } from "./template.ts";

/** In bytes. */
const LONGEST_BODY = 4096;
const MOST_LINES = 10_000;
/** In seconds. The image ends the server itself after 180. */
const STOP = 190;
/** In ms. */
const PULL = 30 * 60_000;
/** For both calls of a measuring together. The backend asks again soon, and it gives up after 10 seconds. */
const MEASURE = 8000;
const COMPOSE = "com.docker.compose.";

/** outdated: today's template would make another container, or nobody can tell. wanted: what it was made with, null when nobody can tell. */
export type ServerState = Runs & { template: string | null; outdated: boolean; wanted: Wanted | null };
/** images: each Java whose image is loaded. */
export type ServerList = { servers: { id: string; running: boolean }[]; docker: Version; images: Java[] };
export type { Stats };

/** The only one that talks to Docker, and only about the Minecraft servers of this install. log gets one line at a time, never text of Docker. */
export function createHelper({ project, timeZone, ports, dockerSocket }: Settings, log: (line: string) => void) {
  const docker = openDocker(dockerSocket);
  const install = { project, timeZone };
  const mostServers = ports.to - ports.from + 1;
  // The backend follows one for each server, the rest is for a look.
  const mostLogs = mostServers + 10;
  const making = new Set<string>();
  let openLogs = 0;
  let toldOld = false;

  async function look(id: string, longest?: number) {
    const name = nameOf(project, id);
    const answer = await docker.find("look for the container", `/containers/${encodeURIComponent(name)}/json`, longest);
    if (!answer) return null;
    const container = fields(answer);
    const labels = maybe(fields(container.Config).Labels);
    const found = typeof container.Name === "string" ? container.Name.replace(/^\//, "") : null;
    return isOurs(found, labels, project, id) ? { key: idOf(container.Id), container, labels, runs: runsOf(container, name) } : "foreign";
  }
  /** Ours with name and both labels. The key is Docker's own id, everything after goes on with that one. */
  async function own(id: string, longest?: number) {
    const found = await look(id, longest);
    if (!found || found === "foreign") throw new HelperProblem("missing", "no such server");
    return found;
  }
  async function ownNetwork(id: string) {
    const name = nameOf(project, id);
    const answer = await docker.find("look for the network", `/networks/${encodeURIComponent(name)}`);
    if (!answer) return null;
    const network = fields(answer);
    return isOurs(network.Name, maybe(network.Labels), project, id) ? { key: idOf(network.Id), containers: Object.keys(maybe(network.Containers)) } : null;
  }
  /** All of ours, whether they run or not. */
  async function servers() {
    const filters = JSON.stringify({ label: [`${LABELS.project}=${project}`] });
    return listOf(await docker.ask("list", "GET", `/containers/json?all=true&filters=${encodeURIComponent(filters)}`)).flatMap(({ Names: names, Labels, State }) => {
      const labels = maybe(Labels);
      const id = labels[LABELS.server];
      if (!isServerId(id) || !Array.isArray(names) || !names.some((name) => isOurs(String(name).replace(/^\//, ""), labels, project, id))) return [];
      return [{ id, labels, running: ["running", "paused", "restarting"].includes(String(State)) }];
    });
  }
  /** Those of the backend that run. One that Compose started for a single command does not count, nor one it did not start: the image has the first two labels too. */
  async function backends() {
    const filters = JSON.stringify({ label: [`${COMPOSE}project=${project}`, `${COMPOSE}service=backend`] });
    const found = listOf(await docker.ask("look for the backend", "GET", `/containers/json?filters=${encodeURIComponent(filters)}`));
    return found
      .map((one) => ({ key: idOf(one.Id), labels: maybe(one.Labels), networks: maybe(maybe(one.NetworkSettings).Networks) }))
      .filter(({ labels }) => labels[`${COMPOSE}project`] === project && labels[`${COMPOSE}service`] === "backend" && labels[`${COMPOSE}oneoff`] === "False");
  }

  /** With the network goes the backend's place in it. What is not ours keeps it, and then Docker keeps the network. */
  async function removeNetwork({ key, containers }: { key: string; containers: string[] }) {
    if (containers.length) {
      for (const backend of await backends()) if (containers.includes(backend.key)) await docker.ask("take the backend out of the network", "POST", `/networks/${key}/disconnect`, { body: { Container: backend.key, Force: false } });
    }
    await docker.ask("remove the network", "DELETE", `/networks/${key}`);
  }

  async function create(body: unknown) {
    const wanted = readWanted(body, ports);
    const { name, container, network } = buildTemplate(wanted, install);
    if (await look(wanted.id)) throw new HelperProblem("exists", "a container has its name");
    // Each one has a port of its own. Those under way are read before the list, so none is missed. One from before the range got smaller holds none of them.
    const holdsPort = ({ labels }: { labels: Record<string, unknown> }) => readLabels(labels, install, ports).wanted !== null;
    if (new Set([...making, ...(await servers()).filter(holdsPort).map(({ id }) => id)]).size > mostServers) throw new HelperProblem("refused", "there are as many servers as ports", "port");
    // Docker would make an empty one.
    if (!(await docker.find("look for the data", `/volumes/${encodeURIComponent(volumeOf(project))}`))) throw new HelperProblem("folder", "the volume with all data is missing");
    await loadImage(container.Image);
    const taken = (error: unknown) => (error instanceof DockerProblem && error.status === 409 ? new HelperProblem("exists", "its name is taken") : error);
    const made = idOf(fields(await docker.ask("make the network", "POST", "/networks/create", { body: network }).catch((error) => Promise.reject(taken(error)))).Id);
    try {
      const { Warnings: warnings } = fields(await docker.ask("make the container", "POST", `/containers/create?name=${encodeURIComponent(name)}`, { body: container }));
      if (Array.isArray(warnings) && warnings.length) log(`create ${wanted.id}: Docker has ${warnings.length} warnings about this machine, "docker info" names them`);
    } catch (error) {
      await undo(wanted.id, made);
      throw taken(error);
    }
    return {};
  }
  /** After half a create. Docker may have made the container although its answer never came. */
  async function undo(id: string, network: string) {
    try {
      const left = await look(id);
      if (left && left !== "foreign" && !left.runs.running) await docker.ask("remove the container", "DELETE", `/containers/${left.key}?v=false&force=false`);
      await docker.ask("remove the network", "DELETE", `/networks/${network}`);
    } catch (error) {
      log(`create ${id}: something is left, remove takes it away: ${whyOf(error)}`);
    }
  }
  const findImage = (image: string) => docker.find("look for the image", `/images/${encodeURIComponent(image)}/json`);
  async function loadImage(image: string) {
    if (await findImage(image)) return;
    const [repository, digest] = image.split("@");
    log(`load ${image}`);
    const why = await docker.pull(repository, digest, PULL);
    if (!(await findImage(image))) throw new HelperProblem("image", `the image could not be loaded: ${why ?? "Docker's own log says why"}`);
  }

  const CHANGES: Record<string, (id: string) => Promise<object>> = {
    async start(id) {
      const { key, labels, runs } = await own(id);
      if (runs.running) return {};
      if (!(await ownNetwork(id))) throw new HelperProblem("outdated", "its network is gone");
      if (readLabels(labels, install, ports).outdated) throw new HelperProblem("outdated", "it was made with another template");
      await docker.ask("start the container", "POST", `/containers/${key}/start`);
      return {};
    },
    async stop(id) {
      const { key } = await own(id);
      await docker.ask("stop the container", "POST", `/containers/${key}/stop?t=${STOP}`, { longest: (STOP + 30) * 1000 });
      return {};
    },
    async remove(id) {
      const found = await look(id);
      if (found === "foreign") throw new HelperProblem("missing", "no such server");
      if (found?.runs.running) throw new HelperProblem("runs", "only one that stands still");
      // Also alone: it is left when something ended in between.
      const network = await ownNetwork(id);
      if (!found && !network) throw new HelperProblem("missing", "no such server");
      if (found) await docker.ask("remove the container", "DELETE", `/containers/${found.key}?v=false&force=false`);
      if (network) await removeNetwork(network);
      return {};
    },
    async join(id) {
      await own(id);
      const network = await ownNetwork(id);
      if (!network) throw new HelperProblem("outdated", "its network is gone");
      const found = await backends();
      if (found.length !== 1) throw new HelperProblem("failed", `there are ${found.length} containers of the backend, not one`);
      const [{ key, networks }] = found;
      if (Object.values(networks).some((one) => maybe(one).NetworkID === network.key)) return {};
      await docker.ask("join the network", "POST", `/networks/${network.key}/connect`, { body: { Container: key } }).catch((error) => {
        if (!(error instanceof DockerProblem) || error.kind !== "joined") throw error;
      });
      return {};
    },
  };

  async function state(id: string): Promise<ServerState> {
    const { labels, runs } = await own(id);
    const { wanted, hash, outdated } = readLabels(labels, install, ports);
    // Docker's clean up takes the network of one that stands still.
    return { ...runs, template: hash, outdated: outdated || (!runs.running && !(await ownNetwork(id))), wanted };
  }
  async function stats(id: string): Promise<Stats> {
    const begun = performance.now();
    const { key, container } = await own(id, MEASURE);
    const left = Math.max(1, Math.ceil(MEASURE - (performance.now() - begun)));
    const cores = numberOf(fields(container.HostConfig).NanoCpus ?? 0) / 1e9;
    return statsOf(fields(await docker.ask("measure", "GET", `/containers/${key}/stats?stream=false`, { longest: left })), cores);
  }
  async function version() {
    const found = versionOf(await docker.version());
    if (found.old && !toldOld) log(`Docker ${found.version} is older than 28.0.0: update it, it can leave ports open to neighbours in the same network`);
    toldOld = found.old;
    return found;
  }
  async function list(body: unknown): Promise<ServerList> {
    fieldsOf(body, []);
    const javas = Object.keys(IMAGES).map(Number) as Java[];
    const [about, found, ...images] = await Promise.all([version(), servers(), ...javas.map((java) => findImage(imageOf({ java })))]);
    return { servers: found.map(({ id, running }) => ({ id, running })), docker: about, images: javas.filter((_, i) => images[i]) };
  }

  /** tail: the last lines. since: from a time on, in ms. One of the two, the other is null. Docker puts its time before each line, so a reader that lost the connection knows which ones it has. */
  async function logs(body: unknown, res: ServerResponse) {
    const { id: given, tail, since, follow } = fieldsOf(body, ["id", "tail", "since", "follow"]);
    const id = readId(given);
    const isCount = (value: unknown, most: number) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= most;
    if (tail !== null && !isCount(tail, MOST_LINES)) throw new HelperProblem("refused", "not a value it takes", "tail");
    if (since !== null && !isCount(since, 8.64e15)) throw new HelperProblem("refused", "not a value it takes", "since");
    if ((tail === null) === (since === null)) throw new HelperProblem("refused", "one of tail and since", "since");
    if (typeof follow !== "boolean") throw new HelperProblem("refused", "not a value it takes", "follow");
    if (openLogs >= mostLogs) throw new HelperProblem("busy", "too many logs are open");
    openLogs++;
    try {
      const { key } = await own(id);
      const from = since === null ? `tail=${tail}` : `since=${(Number(since) / 1000).toFixed(3)}`;
      const source = await docker.stream("read the log", `/containers/${key}/logs?stdout=true&stderr=true&timestamps=true&follow=${follow}&${from}`);
      if (res.destroyed) return void source.destroy();
      res.writeHead(200, { "content-type": "application/octet-stream", connection: "close" });
      res.flushHeaders();
      // It ends both sides when one goes.
      await pipeline(source, unframe(), res).catch(() => {});
    } finally {
      openLogs--;
    }
  }

  const readId = (id: unknown) => {
    if (!isServerId(id)) throw new HelperProblem("refused", "not a value it takes", "id");
    return id;
  };
  const onlyId = (body: unknown) => readId(fieldsOf(body, ["id"]).id);

  const turns = new Map<string, Promise<unknown>>();
  /** What changes a server waits for what changes it already. A look does not, a stop takes minutes. */
  async function inTurn<T>(id: string, res: ServerResponse, work: () => Promise<T>): Promise<T> {
    const mine = (turns.get(id) ?? Promise.resolve()).then(() => {
      // Who asked gave up meanwhile and does not expect it any more.
      if (res.destroyed) throw new HelperProblem("failed", "nobody waits for it any more");
      return work();
    });
    const settled = mine.catch(() => {});
    turns.set(id, settled);
    try {
      return await mine;
    } finally {
      if (turns.get(id) === settled) turns.delete(id);
    }
  }

  const change = (name: string, id: string, res: ServerResponse, work: () => Promise<object>) =>
    inTurn(id, res, async () => {
      const answer = await work();
      log(`${name} ${id}: done`);
      return answer;
    });
  const CALLS = new Map<string, (body: unknown, res: ServerResponse) => Promise<object | void>>([
    [
      "/create",
      (body, res) => {
        const { id } = readWanted(body, ports);
        return change("create", id, res, () => {
          making.add(id);
          return create(body).finally(() => making.delete(id));
        });
      },
    ],
    ...Object.entries(CHANGES).map(([name, work]) => [`/${name}`, (body: unknown, res: ServerResponse) => change(name, onlyId(body), res, () => work(onlyId(body)))] as const),
    ["/list", list],
    ["/state", (body) => state(onlyId(body))],
    ["/stats", (body) => stats(onlyId(body))],
    ["/logs", logs],
  ]);

  const told = new Map<string, string>();
  /** The same trouble comes with every look, once for each call and server is enough. */
  const logOnce = (what: string, line: string) => {
    if (told.get(what) === line) return;
    if (told.size >= 1000) told.clear();
    told.set(what, line);
    log(line);
  };

  const used = new WeakSet<object>();
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000, connectionsCheckingInterval: 5000 }, async (req, res) => {
    // One call for each connection: node never tells an answer that waits behind another one that the caller is gone.
    if (used.has(req.socket)) return void req.socket.destroy();
    used.add(req.socket);
    res.on("error", () => {});
    const answer = (status: number, body: object) => {
      if (res.destroyed) return;
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { "content-type": "application/json", connection: "close" });
      res.end(JSON.stringify(body));
    };
    const call = req.method === "POST" ? CALLS.get(req.url!) : undefined;
    if (!call) return answer(404, { problem: "unknown" });
    let id = "";
    try {
      const body = await readBody(req);
      const about = (body as { id?: unknown } | null)?.id;
      if (isServerId(about)) id = ` ${about}`;
      const given = await call(body, res);
      told.delete(req.url! + id);
      if (given) answer(200, given);
    } catch (error) {
      const { problem, field } = error instanceof HelperProblem ? error : { problem: "failed" as const, field: null };
      if (problem !== "missing") logOnce(req.url! + id, `${req.url!.slice(1)}${id}: ${problem}${field ? ` (${field})` : ""}, ${whyOf(error)}`);
      answer(PROBLEMS[problem], { problem, ...(field && { field }) });
    }
  });
  server.maxConnections = mostLogs + 200;
  return { server, version };
}

/** Our own words only. The message of any other error can hold a piece of what Docker sent. */
export const whyOf = (error: unknown) => (error instanceof HelperProblem ? error.message : `a mistake in the helper, ${error instanceof Error ? `${error.name}${/\n\s+at .*/.exec(error.stack ?? "")?.[0].replace(/\s+/g, " ") ?? ""}` : "unknown"}`);

async function readBody(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of req as AsyncIterable<Buffer>) {
      size += part.length;
      if (size > LONGEST_BODY) throw new HelperProblem("refused", "too long", "body");
      parts.push(part);
    }
  } catch (error) {
    throw error instanceof HelperProblem ? error : new HelperProblem("refused", "the caller went away", "body");
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new HelperProblem("refused", "no JSON", "body");
  }
}
