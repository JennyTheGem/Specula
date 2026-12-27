import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { isUserName } from "../../shared/access.ts";
import type { Access, Account, OpenSession } from "../../shared/contract.ts";
import { accountOf, askAgain } from "./auth/gate.ts";
import { TYPED } from "./auth/signIn.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";

/** Where the own account is signed in. */
export function ownSessions(app: FastifyInstance, parts: Parts) {
  const { sessions, log } = parts;

  app.get("/api/sessions", { config: { access: "account" } }, async ({ me }): Promise<OpenSession[]> => {
    const { session, account } = me!;
    const list = sessions.list(account.id).map(({ id, browser, system, address, signedInAt, usedAt }) => ({ id, browser, system, address, signedInAt, usedAt, current: id === session.id }));
    return list.sort((a, b) => Number(b.current) - Number(a.current));
  });

  app.delete<{ Params: { id: string } }>("/api/sessions/:id", { config: { access: "account" } }, async (request, reply) => {
    sessions.change(({ end }) => {
      const me = askAgain(parts, request);
      const session = sessions.byId(request.params.id);
      // One of someone else answers like one that is not there.
      if (session?.account !== me.account.id) throw new Refusal("unknown");
      // That one ends with the sign out.
      if (session.id === me.session.id) throw new Refusal("invalid");
      end({ id: session.id });
      log.add(me.account, { kind: "sessionEnded", browser: session.browser, system: session.system });
    });
    return reply.code(204).send();
  });

  app.delete("/api/sessions", { config: { access: "account" } }, async (request, reply) => {
    sessions.change(({ end }) => {
      const { account, session } = askAgain(parts, request);
      if (sessions.list(account.id).length > 1) log.add(account, { kind: "otherSessionsEnded" });
      end({ account: account.id, except: session.id });
    });
    return reply.code(204).send();
  });
}

const ACCESS = { admin: { type: "boolean" }, servers: { type: "object", additionalProperties: { type: "string", enum: ["moderator", "helper"] } } };
const NEW = { body: { type: "object", additionalProperties: false, required: ["name", "password", "admin", "servers"], properties: { name: TYPED, password: TYPED, ...ACCESS } } };

/** The accounts of everyone, for admins. */
export function accounts(app: FastifyInstance, parts: Parts) {
  const { db, passwords, sessions, log, clock } = parts;
  const ids = db.prepare<[], string>("SELECT id FROM accounts ORDER BY rowid").pluck();
  const isTaken = db.prepare<[string]>("SELECT 1 FROM accounts WHERE name = ?");
  const isServer = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL");
  const addRole = db.prepare("INSERT INTO roles (account, server, role) VALUES (?, ?, ?)");
  /** Without the roles on servers that are not there. */
  const realRoles = (roles: Access["servers"]) => Object.entries(roles).filter(([server]) => isServer.get(server));

  app.get("/api/accounts", { config: { access: "admin" } }, async (): Promise<Account[]> => ids.all().map((id) => accountOf(db, id)!));

  app.post<{ Body: Access & { name: string; password: string } }>("/api/accounts", { config: { access: "admin" }, schema: NEW }, async (request, reply) => {
    const { name, password, admin, servers } = request.body;
    const allowed = () => {
      const { account } = askAgain(parts, request);
      const problem = isUserName(name) ? passwords.problem(password, name) : "invalid";
      if (problem) throw new Refusal(problem);
      if (isTaken.get(name)) throw new Refusal("taken");
      if (admin) askAgain(parts, request, { confirmed: true });
      return account;
    };
    sessions.change(allowed);
    const hash = await passwords.hash(password, "known");
    // All of it again: the hash was slow.
    sessions.change(() => {
      const me = allowed();
      const id = randomUUID();
      db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, ?, ?, 0, ?)").run(id, name, hash, Number(admin), clock());
      for (const [server, role] of realRoles(servers)) addRole.run(id, server, role);
      log.add(me, { kind: "accountAdded", account: name });
    });
    return reply.code(204).send();
  });
}
