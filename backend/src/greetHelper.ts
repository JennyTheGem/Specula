import { setTimeout as sleep } from "node:timers/promises";
import type { ServerList } from "./docker/helper.ts";
import { DockerError, type DockerHelper } from "./dockerHelper.ts";

/** Asks the helper once whether Docker is there. It may still be starting, so that alone waits a little. line is for the log, found what it answered, null when that was nothing. */
export async function greetHelper(helper: Pick<DockerHelper, "list">, { tries = 10, pause = 1000 } = {}): Promise<{ line: string; found: ServerList | null }> {
  for (;;) {
    try {
      const found = await helper.list();
      const { docker } = found;
      const line = `Docker helper: reached, with Docker ${docker.version}.${docker.old ? " That is older than 28.0.0: update Docker, it can leave ports open to neighbours in the same network." : ""}`;
      return { line, found };
    } catch (error) {
      if (!(error instanceof DockerError)) throw error;
      if (error.problem === "noHelper" && --tries > 0) {
        await sleep(pause);
        continue;
      }
      const { problem } = error;
      if (problem === "docker") return { line: "Docker helper: reached, but Docker does not answer it.", found: null };
      if (problem === "old") return { line: "Docker helper: reached, but Docker is older than 26 and cannot run Minecraft servers. Update it.", found: null };
      return { line: `Docker helper: not reached (${problem}). Minecraft servers cannot be started.`, found: null };
    }
  }
}
