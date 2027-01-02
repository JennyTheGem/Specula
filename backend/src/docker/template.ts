import { createHash } from "node:crypto";
import type { ServerType } from "../../../shared/contract.ts";
import { IMAGES, SERVER_TYPES, versionRow, type VersionRow } from "../../../shared/minecraftVersions.ts";
import { isServerId, LEAST_MEMORY } from "../../../shared/newServer.ts";
import { HelperProblem } from "./problems.ts";

/** All that a server's container depends on. memory in GB, cpu in cores or null for no limit. */
export type Wanted = { id: string; type: ServerType; version: string; loader: string | null; installer: string | null; map: boolean; memory: number; cpu: number | null; port: number };
export type Ports = { from: number; to: number };
/** What holds for every server of this install. */
export type Install = { project: string; timeZone: string };

export const LABELS = { project: "specula.project", server: "specula.server", template: "specula.template", wanted: "specula.wanted" } as const;
const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** Docker's own names for the container and its network, both the same. */
export const nameOf = (project: string, id: string) => `${project}-mc-${id}`;

const NUMBER = "(0|[1-9]\\d{0,5})";
const three = new RegExp(`^${NUMBER}(\\.${NUMBER}){2}$`);
const threeOrFour = new RegExp(`^${NUMBER}(\\.${NUMBER}){2,3}$`);
const build = /^[1-9]\d{0,5}$/;
type Part = { env: string; is: RegExp };
/** Exact numbers only. A server keeps the loader it was made with, so it can be one that the table no longer has. */
const LOADERS: Record<ServerType, { loader: Part | null; installer: Part | null }> = {
  Fabric: { loader: { env: "FABRIC_LOADER_VERSION", is: three }, installer: { env: "FABRIC_LAUNCHER_VERSION", is: three } },
  Quilt: { loader: { env: "QUILT_LOADER_VERSION", is: three }, installer: { env: "QUILT_INSTALLER_VERSION", is: three } },
  NeoForge: { loader: { env: "NEOFORGE_VERSION", is: threeOrFour }, installer: null },
  Forge: { loader: { env: "FORGE_VERSION", is: threeOrFour }, installer: null },
  Paper: { loader: { env: "PAPER_BUILD", is: build }, installer: null },
  Purpur: { loader: { env: "PURPUR_BUILD", is: build }, installer: null },
  Vanilla: { loader: null, installer: null },
};
const fits = (part: Part | null, value: unknown) => (part ? typeof value === "string" && part.is.test(value) : value === null);
const isWhole = (value: unknown, from: number, to: number) => Number.isInteger(value) && (value as number) >= from && (value as number) <= to;

/** An object with exactly these fields, whatever came. */
export function fieldsOf(value: unknown, names: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HelperProblem("refused", "no object", "body");
  const strange = Object.keys(value).find((key) => !names.includes(key));
  if (strange !== undefined) throw new HelperProblem("refused", "a field nobody knows", strange.slice(0, 40).replace(/[^\w-]/g, "?"));
  const left = names.find((name) => !Object.hasOwn(value, name));
  if (left) throw new HelperProblem("refused", "a field is missing", left);
  return value as Record<string, unknown>;
}

const NAMES = ["id", "type", "version", "loader", "installer", "map", "memory", "cpu", "port"] as const satisfies (keyof Wanted)[];

/** Checks every field by itself, whoever checked it before. Throws a HelperProblem with the field's name. */
export function readWanted(value: unknown, ports: Ports): Wanted {
  const { id, type, version, loader, installer, map, memory, cpu, port } = fieldsOf(value, NAMES);
  const refuse = (field: keyof Wanted) => new HelperProblem("refused", "not a value it takes", field);
  if (!isServerId(id)) throw refuse("id");
  if (!SERVER_TYPES.includes(type as ServerType)) throw refuse("type");
  const row = versionRow(type, version);
  if (!row) throw refuse("version");
  const parts = LOADERS[type as ServerType];
  if (!fits(parts.loader, loader)) throw refuse("loader");
  if (!fits(parts.installer, installer)) throw refuse("installer");
  if (typeof map !== "boolean" || (map && !row.map)) throw refuse("map");
  if (!isWhole(memory, LEAST_MEMORY, 1024)) throw refuse("memory");
  if (cpu !== null && !isWhole(cpu, 1, 1024)) throw refuse("cpu");
  if (!isWhole(port, ports.from, ports.to)) throw refuse("port");
  return { id, type, version, loader, installer, map, memory, cpu, port } as Wanted;
}

/** In MB. Threads, loaded classes, network buffers and compiled code lie beside the heap: a fifth, and never less than 1 GB, or the system ends the server as soon as many chunks are loaded. */
export const heapOf = (memory: number) => Math.floor(Math.min(memory * 1024 * 0.8, (memory - 1) * 1024));

/** Modrinth's ids, a name there can change hands. */
const BLUEMAP = "swbUV1cr";
const FABRIC_API = "P7dR8mSH";
/** With the id of a version the image asks for no other one. Empty takes away what it put there before. */
function modsOf({ map }: Wanted, row: VersionRow) {
  if (!map || !row.map) return "";
  return [`${BLUEMAP}:${row.map.id}`, ...(row.fabricApi ? [`${FABRIC_API}:${row.fabricApi.id}`] : [])].join(",");
}

export const imageOf = (row: Pick<VersionRow, "java">) => `itzg/minecraft-server@${IMAGES[row.java].digest}`;

/** Every name is one of the image's own. */
function envOf(wanted: Wanted, row: VersionRow, timeZone: string) {
  const { loader, installer } = LOADERS[wanted.type];
  return [
    // Fixed: the backend makes no server before someone accepted Mojang's terms.
    "EULA=TRUE",
    `TYPE=${wanted.type.toUpperCase()}`,
    `VERSION=${wanted.version}`,
    ...(loader ? [`${loader.env}=${wanted.loader}`] : []),
    ...(installer ? [`${installer.env}=${wanted.installer}`] : []),
    `MEMORY=${heapOf(wanted.memory)}M`,
    `TZ=${timeZone}`,
    // In seconds, then the image ends the server itself.
    "STOP_DURATION=180",
    // These two belong together: without a password the image can only stop the server through its console.
    "SKIP_SERVER_PROPERTIES=true",
    "ENABLE_RCON=false",
    "SKIP_DOWNLOAD_DEFAULTS=true",
    "IGNORE_FAILED_UPGRADES=true",
    `MODRINTH_PROJECTS=${modsOf(wanted, row)}`,
    // The backend writes that file. Not log4j2.xml, the image deletes that one.
    "JVM_OPTS=-Dlog4j.configurationFile=specula-log4j2.xml -Dlog4j2.formatMsgNoLookups=true",
  ];
}

/**
 * The one request for the container and its network, as Docker's API takes them. What is not in here on purpose: seccomp, AppArmor and the masked parts of /proc,
 * because Docker's own are only used while nobody names them, and the start command, which the digest of the image fixes.
 */
export function buildTemplate(wanted: Wanted, { project, timeZone }: Install) {
  const row = versionRow(wanted.type, wanted.version);
  if (!row) throw new HelperProblem("refused", "not in the table", "version");
  const name = nameOf(project, wanted.id);
  const ours = { [LABELS.project]: project, [LABELS.server]: wanted.id };
  const network = {
    Name: name,
    Driver: "bridge",
    Internal: false,
    Attachable: false,
    Ingress: false,
    EnableIPv6: false,
    // Docker shuts networks off from each other only in this mode, and its settings file can name another one for all new networks.
    Options: { "com.docker.network.bridge.gateway_mode_ipv4": "nat", "com.docker.network.bridge.enable_icc": "true", "com.docker.network.bridge.enable_ip_masquerade": "true" },
    Labels: ours,
  };
  const container = {
    Image: imageOf(row),
    Hostname: "minecraft",
    User: "10001:10001",
    WorkingDir: "/data",
    Env: envOf(wanted, row, timeZone),
    Tty: false,
    OpenStdin: false,
    StopSignal: "SIGTERM",
    // Only counts when the machine shuts down: most systems end Docker after 90 seconds.
    StopTimeout: 80,
    // Nobody reads it, RCON says whether the server is there.
    Healthcheck: { Test: ["NONE"] },
    ExposedPorts: { "25565/tcp": {} },
    HostConfig: {
      Privileged: false,
      CapAdd: [],
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      ReadonlyRootfs: true,
      // Mods load their libraries from there.
      Tmpfs: { "/tmp": "rw,exec,nosuid,nodev,mode=1777,size=256m" },
      // The same number twice: nothing goes to the disk.
      Memory: wanted.memory * GB,
      MemorySwap: wanted.memory * GB,
      OomKillDisable: false,
      NanoCpus: (wanted.cpu ?? 0) * 1e9,
      // Half of what Specula keeps, so its page still answers.
      CpuShares: 512,
      PidsLimit: 1024,
      ShmSize: 64 * MB,
      // No crash files: they are as big as the memory and would land in the world's folder. Docker's own settings often allow them.
      Ulimits: [{ Name: "core", Soft: 0, Hard: 0 }],
      // The scripts that get the server ready are deaf as the first process: a stop would be lost, the world would start and Docker would kill it.
      Init: true,
      RestartPolicy: { Name: "no", MaximumRetryCount: 0 },
      AutoRemove: false,
      LogConfig: { Type: "local", Config: { "max-size": "10m", "max-file": "3" } },
      IpcMode: "private",
      CgroupnsMode: "private",
      PidMode: "",
      UTSMode: "",
      UsernsMode: "",
      Devices: [],
      GroupAdd: [],
      Binds: [],
      VolumesFrom: [],
      // NoCopy, or Docker gives an empty folder to the image's own user.
      Mounts: [{ Type: "volume", Source: volumeOf(project), Target: "/data", ReadOnly: false, VolumeOptions: { NoCopy: true, Subpath: `servers/${wanted.id}` } }],
      NetworkMode: name,
      PublishAllPorts: false,
      PortBindings: { "25565/tcp": [{ HostIp: "", HostPort: String(wanted.port) }] },
      Links: [],
      ExtraHosts: [],
    },
    NetworkingConfig: { EndpointsConfig: { [name]: {} } },
    Labels: { ...ours, [LABELS.wanted]: JSON.stringify(wanted) } as Record<string, string>,
  };
  const hash = createHash("sha256").update(JSON.stringify([name, container, network])).digest("hex");
  container.Labels[LABELS.template] = hash;
  return { name, hash, container, network };
}

/** All data of this install. */
export const volumeOf = (project: string) => `${project}_data`;

/** What a container was made from and whether today's template would make another one. Null: nobody can tell any more. */
export function readLabels(labels: Record<string, unknown>, install: Install, ports: Ports): { wanted: Wanted | null; hash: string | null; outdated: boolean } {
  const text = labels[LABELS.template];
  const hash = typeof text === "string" && /^[\da-f]{64}$/.test(text) ? text : null;
  try {
    const wanted = readWanted(JSON.parse(String(labels[LABELS.wanted])), ports);
    return { wanted, hash, outdated: buildTemplate(wanted, install).hash !== hash };
  } catch {
    return { wanted: null, hash, outdated: true };
  }
}
