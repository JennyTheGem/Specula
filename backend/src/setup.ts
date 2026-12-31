import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { isUserName } from "../../shared/access.ts";
import type { NewServer, SetupAccess, SetupInfo, SetupValues, SignedIn } from "../../shared/contract.ts";
import { offeredVersions, SERVER_TYPES, versionRow, type VersionRow } from "../../shared/minecraftVersions.ts";
import { newServerId } from "../../shared/newServer.ts";
import { isBotToken, nameProblem } from "../../shared/text.ts";
import { accountOf, askSetupAgain, isSetUp } from "./auth/gate.ts";
import { answerFor, bodyOf, tryOnce, TYPED } from "./auth/signIn.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { acceptBrowser, codeAccepted, createTries, forgetSetup, isRightCode, makeCode } from "./setupCode.ts";

/** How long a wrong code takes. */
const SLOW = 1000;
/** So many wrong ones are held open at once over all addresses, the others are answered right away. */
export const MOST_SLOW = 50;

/** Whole GB, rounded down: a limit has to fit into what is really there. */
const hostMemory = () => Math.max(1, Math.floor(totalmem() / 2 ** 30));

const object = (properties: Record<string, object>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const VALUES = {
  body: object({
    user: TYPED,
    password: TYPED,
    discordToken: TYPED,
    eula: { const: true },
    server: object({ name: TYPED, type: TYPED, version: TYPED, memory: { type: "integer", minimum: 1 } }),
  }),
};

/** Writes a new server, which is stopped. Its container is made later, with the loader and installer that are saved here. Returns its id. */
function addServer({ db, clock, config }: Parts, { name, type, version, memory }: NewServer, { loader, installer }: VersionRow): string {
  const known = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ?");
  // A folder that is there holds the world of another one.
  const id = newServerId(name, (id) => known.get(id) !== undefined || existsSync(join(config.dataDir, "servers", id)));
  db.prepare("INSERT INTO servers (id, name, type, version, loader, installer, memory, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, name.trim(), type, version, loader, installer, memory, clock());
  return id;
}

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
  const { db, cookies, sessions, steady, clock, passwords, bot, log } = parts;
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
    versions: offeredVersions(),
  }));

  app.post<{ Body: SetupValues }>("/api/setup", { config: { access: "setup" }, schema: VALUES }, async (request, reply): Promise<SignedIn> => {
    const { user, password, discordToken, server } = request.body;
    if (!isUserName(user) || nameProblem(server.name, []) || server.memory > hostMemory() || (discordToken && !isBotToken(discordToken))) throw new Refusal("invalid");
    const row = versionRow(server.type, server.version);
    if (!row?.offered) throw new Refusal("invalid");
    const problem = passwords.problem(password, user);
    if (problem) throw new Refusal(problem);
    // One at a time for the whole setup.
    const hash = await tryOnce(parts, { account: "setup" }, () => passwords.hash(password, "known"));

    const { session, known, answer } = sessions.change(({ open, remember }) => {
      // The hash was slow, and someone else may have been faster.
      askSetupAgain(parts, request);
      const me = { id: randomUUID(), name: user };
      db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, ?, 1, 1, ?)").run(me.id, me.name, hash, clock());
      db.prepare("INSERT INTO owner (id, account) VALUES (1, ?)").run(me.id);
      db.prepare("INSERT INTO eula (id, account, name, acceptedAt) VALUES (1, ?, ?, ?)").run(me.id, me.name, clock());
      log.add(me, { kind: "setUp" });
      if (discordToken) {
        bot.setToken(discordToken);
        log.add(me, { kind: "discordTokenSet" });
      }
      log.add(me, { kind: "serverAdded" }, addServer(parts, server, row));
      forgetSetup(db);
      const { id, token } = open(me.id, { address: request.address, userAgent: request.headers["user-agent"] ?? "" });
      return { session: token, known: remember(me.id, cookies.read(request, "known")), answer: answerFor(parts, { session: sessions.byId(id)!, account: accountOf(db, me.id)! }) };
    });
    cookies.set(reply, "session", session);
    cookies.set(reply, "known", known);
    cookies.clear(reply, "setup");
    return answer;
  });
}
