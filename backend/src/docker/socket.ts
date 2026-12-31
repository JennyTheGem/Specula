import { once } from "node:events";
import { lstatSync, unlinkSync } from "node:fs";
import type { Server } from "node:http";
import { connect } from "node:net";
import { StartError } from "./settings.ts";

/** One that a helper left behind when it was killed. One that still answers stays. */
async function clear(path: string) {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (!found) return;
  if (!found.isSocket()) throw new StartError("HELPER_SOCKET is the path of something else than a socket.");
  const line = connect(path);
  const answers = await Promise.race([once(line, "connect").then(() => true), once(line, "error").then(() => false)]).catch(() => false);
  line.destroy();
  if (answers) throw new StartError("Another Docker helper listens at HELPER_SOCKET already.");
  unlinkSync(path);
}

/** Only the helper's own user and group reach the socket. group: the one of the backend, which the helper has to run with. */
export async function listen(server: Server, path: string, group: number) {
  const windows = process.platform === "win32";
  if (!windows) {
    if (process.getegid!() !== group) throw new StartError(`The backend could not reach HELPER_SOCKET: the Docker helper has to run with the group ${group}.`);
    await clear(path);
  }
  // It gets its final rights as it is made: a change afterwards goes by the path, and there could be a link by then.
  const before = process.umask(0o117);
  try {
    server.listen(path);
    await once(server, "listening");
  } catch {
    throw new StartError("HELPER_SOCKET cannot be opened: its folder is missing or not writable, or another helper runs.");
  } finally {
    process.umask(before);
  }
}
