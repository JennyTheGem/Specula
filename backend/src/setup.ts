import { availableParallelism, totalmem } from "node:os";
import type { FastifyInstance } from "fastify";
import type { SetupAccess, SetupInfo } from "../../shared/contract.ts";
import { MINECRAFT_VERSIONS, SERVER_TYPES } from "../../shared/newServer.ts";
import { isSetUp } from "./auth/gate.ts";
import { bodyOf } from "./auth/signIn.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { acceptBrowser, codeAccepted, createTries, forgetSetup, isRightCode, makeCode } from "./setupCode.ts";

/** How long a wrong code takes. */
const SLOW = 1000;
/** So many wrong ones are held open at once over all addresses, the others are answered right away. */
export const MOST_SLOW = 50;

/** Whole GB, rounded down: a limit has to fit into what is really there. */
const hostMemory = () => Math.max(1, Math.floor(totalmem() / 2 ** 30));

/** For every start: the new code, or null when there is an owner. Then nothing of the setup is left. */
export function startSetup(parts: Parts): string | null {
  return parts.sessions.change(() => {
    if (!isSetUp(parts)) return makeCode(parts.db);
    forgetSetup(parts.db);
    return null;
  });
}

/** The first setup. Once there is an owner the gate refuses all of it, for good. */
export function setup(app: FastifyInstance, parts: Parts) {
  const { db, cookies, sessions, steady } = parts;
  const tries = createTries(steady);
  let slow = 0;

  app.get("/api/setup", { config: { access: "setupOpen" } }, async (request): Promise<SetupAccess> => {
    const accepted = codeAccepted(parts, request);
    return { accepted, waitFor: accepted ? 0 : tries.waitFor(request.address) };
  });

  app.post<{ Body: { code: string } }>("/api/setup/code", { config: { access: "setupOpen" }, schema: bodyOf("code") }, async (request, reply): Promise<SetupAccess> => {
    const { address } = request;
    if (codeAccepted(parts, request)) return { accepted: true, waitFor: 0 };
    const waitFor = tries.waitFor(address);
    // Not even the right one counts now.
    if (waitFor > 0) return { accepted: false, waitFor };
    const token = sessions.change(() => (!isSetUp(parts) && isRightCode(db, request.body.code) ? acceptBrowser(parts) : null));
    if (token) {
      cookies.set(reply, "setup", token);
      return { accepted: true, waitFor: 0 };
    }
    // Counted before the pause, or many at once would all be the first.
    tries.wrong(address);
    if (slow < MOST_SLOW) {
      slow++;
      await new Promise((resolve) => setTimeout(resolve, SLOW));
      slow--;
      if (isSetUp(parts)) throw new Refusal("forbidden");
    }
    return { accepted: false, waitFor: tries.waitFor(address) };
  });

  app.get("/api/setup/info", { config: { access: "setupOrAdmin" } }, async (): Promise<SetupInfo> => ({
    hostMemory: hostMemory(),
    hostCores: availableParallelism(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    types: SERVER_TYPES,
    versions: MINECRAFT_VERSIONS,
  }));
}
