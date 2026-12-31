import { setTimeout as sleep } from "node:timers/promises";
import { DockerError, type DockerHelper } from "./dockerHelper.ts";

/** Asks the helper once whether Docker is there. It may still be starting, so that alone waits a little. The one line for the log. */
export async function greetHelper(helper: Pick<DockerHelper, "list">, { tries = 10, pause = 1000 } = {}): Promise<string> {
  for (;;) {
    try {
      const { docker } = await helper.list();
      return `Docker helper: reached, with Docker ${docker.version}.${docker.old ? " That is older than 28.0.0: update Docker, it can leave ports open to neighbours in the same network." : ""}`;
    } catch (error) {
      if (!(error instanceof DockerError)) throw error;
      if (error.problem === "noHelper" && --tries > 0) {
        await sleep(pause);
        continue;
      }
      if (error.problem === "docker") return "Docker helper: reached, but Docker does not answer it.";
      if (error.problem === "old") return "Docker helper: reached, but Docker is older than 26 and cannot run Minecraft servers. Update it.";
      return `Docker helper: not reached (${error.problem}). Minecraft servers cannot be started.`;
    }
  }
}
