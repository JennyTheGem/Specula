import { isAbsolute } from "node:path";
import type { Install, Ports } from "./template.ts";

/** Stops the start. Its text is one plain sentence for whoever runs Specula. */
export class StartError extends Error {}

export const PORTS_RULE = "SERVER_PORTS has to be a range from 1024 to 65535, such as 25565-25599.";
/** The range for Minecraft servers. The backend reads the same line of .env. Null: it is none. */
export function readPorts(value: string): Ports | null {
  const range = /^(\d{4,5})-(\d{4,5})$/.exec(value);
  const [from, to] = [Number(range?.[1]), Number(range?.[2])];
  return !range || from < 1024 || to > 65535 || from > to ? null : { from, to };
}

export type Settings = Install & { ports: Ports; /** Where the backend calls. */ socket: string; dockerSocket: string };

function isTimeZone(value: string) {
  // It goes into the environment of every server.
  if (!/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** A path on Linux, a named pipe on Windows. 107 letters are all that a socket's path can have. */
const isSocket = (value: string) => (process.platform === "win32" ? /^\\\\[.?]\\pipe\\[^\\/]{1,200}$/.test(value) : isAbsolute(value) && Buffer.byteLength(value) <= 107 && !value.includes("\0"));

/** Reads and checks the environment once. An empty value counts as not set. */
export function readSettings(env: Record<string, string | undefined>): Settings {
  const read = (name: string, otherwise = "") => env[name]?.trim() || otherwise;

  const project = read("PROJECT");
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(project)) throw new StartError("PROJECT has to be the name of the Compose project: at most 40 of a to z, digits, - and _.");
  const ports = readPorts(read("SERVER_PORTS"));
  if (!ports) throw new StartError(PORTS_RULE);
  const timeZone = read("TZ", "UTC");
  if (!isTimeZone(timeZone)) throw new StartError("TZ has to be the name of a time zone, such as Europe/Berlin.");
  const socketOf = (name: string, otherwise?: string) => {
    const value = read(name, otherwise);
    if (!isSocket(value)) throw new StartError(`${name} has to be the full path of a socket, such as /run/specula/docker.sock.`);
    return value;
  };
  return { project, ports, timeZone, socket: socketOf("HELPER_SOCKET"), dockerSocket: socketOf("DOCKER_SOCKET", process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock") };
}
