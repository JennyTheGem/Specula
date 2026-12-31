import { isIP } from "node:net";
import { DockerProblem } from "./talk.ts";
import { LABELS, nameOf } from "./template.ts";

// What Docker answered, read field by field. Nothing else of it gets any further.

type Fields = Record<string, unknown>;
const strange = () => new DockerProblem("failed", "Docker's answer has another shape than expected");
export const fields = (value: unknown): Fields => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw strange();
  return value as Fields;
};
export const listOf = (value: unknown): Fields[] => {
  if (!Array.isArray(value)) throw strange();
  return value.map(fields);
};
/** What may be missing or null. */
export const maybe = (value: unknown): Fields => (value === undefined || value === null ? {} : fields(value));
export const numberOf = (value: unknown) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw strange();
  return value;
};
/** The only thing of Docker that goes back into an address. */
export const idOf = (value: unknown) => {
  if (typeof value !== "string" || !/^[\da-f]{64}$/.test(value)) throw strange();
  return value;
};

/** Whether name and both labels are those of our server. All three, always. */
export const isOurs = (name: unknown, labels: Fields, project: string, id: string) => name === nameOf(project, id) && labels[LABELS.project] === project && labels[LABELS.server] === id;

/** In ms. Docker writes the year 1 for never. */
function timeOf(value: unknown) {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return time > 0 ? time : null;
}

/** since: when it began or ended, null before its first start. exitCode: only of one that ended. address: in its own network, only while it runs. */
export type Runs = { running: boolean; since: number | null; exitCode: number | null; outOfMemory: boolean; address: string | null };

export function runsOf(container: Fields, network: string): Runs {
  const state = fields(container.State);
  const running = state.Running === true || state.Restarting === true || state.Paused === true;
  const ended = !running && timeOf(state.FinishedAt) !== null;
  const address = maybe(maybe(maybe(container.NetworkSettings).Networks)[network]).IPAddress;
  return {
    running,
    since: timeOf(running ? state.StartedAt : state.FinishedAt),
    exitCode: ended ? numberOf(state.ExitCode) : null,
    outOfMemory: state.OOMKilled === true,
    address: running && typeof address === "string" && isIP(address) ? address : null,
  };
}

/** memory in bytes, cpu in percent of what the server may use at most. */
export type Stats = { memory: { used: number; limit: number }; cpu: number };

export function statsOf(answer: Fields, cores: number): Stats {
  const memory = maybe(answer.memory_stats);
  // It does not run.
  if (memory.usage === undefined) return { memory: { used: 0, limit: 0 }, cpu: 0 };
  const more = maybe(memory.stats);
  // Files the system only keeps in case they are read again.
  const spare = numberOf(more.inactive_file ?? more.total_inactive_file ?? 0);
  const [now, before] = [fields(answer.cpu_stats), maybe(answer.precpu_stats)];
  const used = numberOf(maybe(now.cpu_usage).total_usage) - numberOf(maybe(before.cpu_usage).total_usage ?? 0);
  const passed = numberOf(now.system_cpu_usage ?? 0) - numberOf(before.system_cpu_usage ?? 0);
  const online = numberOf(now.online_cpus ?? 1);
  // Without a first look there is nothing to compare with.
  const percent = before.system_cpu_usage && passed > 0 && used > 0 ? ((used / passed) * online * 100) / (cores || online || 1) : 0;
  return { memory: { used: Math.max(0, numberOf(memory.usage) - spare), limit: numberOf(memory.limit) }, cpu: Math.min(100, Math.round(percent * 10) / 10) };
}

export type Version = { version: string; old: boolean };
/** old: before 28.0.0, which lets neighbours in the same network reach ports that are only for this machine. */
export function versionOf(answer: unknown): Version {
  const { Version: version } = fields(answer);
  if (typeof version !== "string" || !/^[\w.+~-]{1,64}$/.test(version)) throw strange();
  const major = /^(\d+)\./.exec(version);
  return { version, old: major !== null && Number(major[1]) < 28 };
}
