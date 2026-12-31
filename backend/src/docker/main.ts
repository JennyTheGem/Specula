// The Docker helper: a process of its own, with Docker's socket and nothing else. It loads only node: modules, this folder and shared/.
import { createHelper, whyOf } from "./helper.ts";
import { readSettings, StartError } from "./settings.ts";
import { listen } from "./socket.ts";

/** The backend's group. */
const BACKEND = 10001;

try {
  const settings = readSettings(process.env);
  const { server, version } = createHelper(settings, (line) => console.log(`docker helper: ${line}`));
  await listen(server, settings.socket, BACKEND);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      server.close();
      // Docker goes on with a stop by itself.
      setTimeout(() => process.exit(0), 1000).unref();
      server.closeAllConnections();
    });
  }
  console.log(`docker helper: ready for ${settings.project}`);
  await version().catch((error) => console.log(`docker helper: ${whyOf(error)}. It tries again with the next call`));
} catch (error) {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
