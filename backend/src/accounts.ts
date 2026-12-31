import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { isRaise, isUserName, roleOn } from "../../shared/access.ts";
import { accountAdded, accountChanged, changedParts } from "../../shared/activity.ts";
import type { Access, AccessChanges, Account, OpenSession, Role } from "../../shared/contract.ts";
import { accountOf, askAgain } from "./auth/gate.ts";
import { questionOf, tryOnce, TYPED, withPassword, type Typed } from "./auth/signIn.ts";
import { turnOff } from "./auth/twoFactor.ts";
import { Refusal } from "./http/errors.ts";
import { namesChanged } from "./minecraftName.ts";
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

const access = (...roles: (Role | null)[]) => ({ admin: { type: "boolean" }, servers: { type: "object", additionalProperties: { enum: roles } } });
const NEW = { body: { type: "object", additionalProperties: false, required: ["name", "password", "admin", "servers"], properties: { name: TYPED, password: TYPED, ...access("admin", "moderator", "helper") } } };
/** Only what changes, the rest stays: an old form must not give back a right that someone just took. */
const CHANGES = { body: { type: "object", additionalProperties: false, properties: { password: TYPED, ...access("admin", "moderator", "helper", null) } } };

/** The accounts of everyone, for overall admins. */
export function accounts(app: FastifyInstance, parts: Parts) {
  const { db, passwords, sessions, log, live, clock } = parts;
  const ids = db.prepare<[], string>("SELECT id FROM accounts ORDER BY rowid").pluck();
  const isTaken = db.prepare<[string]>("SELECT 1 FROM accounts WHERE name = ?");
  const isServer = db.prepare<[string]>("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL");
  const setRole = db.prepare("INSERT INTO roles (account, server, role) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role");
  const dropRole = db.prepare("DELETE FROM roles WHERE account = ? AND server = ?");
  /** Without servers that are not there, one can be gone since the form was opened. */
  const realRoles = <R extends Role | null>(roles: Record<string, R>) => Object.entries(roles).filter(([server]) => isServer.get(server));
  /** One at a time for the admin who asks. */
  const hashFor = (request: FastifyRequest, password: string) => tryOnce(parts, { account: request.me!.account.id }, () => passwords.hash(password, "known"));
  /** Nobody changes their own account or the owner's here. */
  const someoneElse = (me: Account, id: string) => {
    const other = accountOf(db, id);
    if (!other) throw new Refusal("unknown");
    if (other.id === me.id || other.owner) throw new Refusal("forbidden");
    return other;
  };

  app.get("/api/accounts", { config: { access: "admin" } }, async (): Promise<Account[]> => ids.all().map((id) => accountOf(db, id)!));

  app.post<{ Body: Access & { name: string; password: string } }>("/api/accounts", { config: { access: "admin" }, schema: NEW }, async (request, reply) => {
    const { name, password, admin, servers } = request.body;
    const allowed = () => {
      const { account } = askAgain(parts, request);
      const problem = isUserName(name) ? passwords.problem(password, name) : "invalid";
      if (problem) throw new Refusal(problem);
      if (isTaken.get(name)) throw new Refusal("taken");
      // Else someone at an open session leaves an account behind that outlives it.
      askAgain(parts, request, { confirmed: true });
      return account;
    };
    sessions.change(allowed);
    const hash = await hashFor(request, password);
    // All of it again: the hash was slow.
    sessions.change(() => {
      const me = allowed();
      const id = randomUUID();
      db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, ?, ?, 0, ?)").run(id, name, hash, Number(admin), clock());
      const roles = realRoles(servers);
      for (const [server, role] of roles) setRole.run(id, server, role);
      live.send({ type: "accounts" });
      log.add(me, accountAdded(name, { admin, servers: Object.fromEntries(roles) }));
    });
    return reply.code(204).send();
  });

  app.patch<{ Params: { id: string }; Body: AccessChanges & { password?: string } }>("/api/accounts/:id", { config: { access: "admin" }, schema: CHANGES }, async (request, reply) => {
    const { password, admin, servers } = request.body;
    /** What there is to do, null when it is all like that already. */
    const allowed = () => {
      const { account: me } = askAgain(parts, request);
      const before = someoneElse(me, request.params.id);
      const problem = password === undefined ? null : passwords.problem(password, before.name);
      if (problem) throw new Refusal(problem);
      const roles = realRoles(servers ?? {}).filter(([server, role]) => roleOn(before.servers, server) !== role);
      const has = new Map(Object.entries(before.servers));
      for (const [server, role] of roles) {
        if (role) has.set(server, role);
        else has.delete(server);
      }
      const after = { admin: admin ?? before.admin, servers: Object.fromEntries(has) };
      const changed = changedParts(before, after, password !== undefined);
      // An overall admin's roles count again once that right is gone.
      if (before.admin && after.admin && roles.length) changed.unshift("servers");
      if (!changed.length) return null;
      const raises = roles.some(([server, role]) => isRaise(roleOn(before.servers, server), role));
      if (password !== undefined || before.admin || after.admin || raises) askAgain(parts, request, { confirmed: true });
      return { me, before, after, changed, roles };
    };
    if (password !== undefined) sessions.change(allowed);
    const hash = password === undefined ? null : await hashFor(request, password);
    sessions.change(({ end, forget }) => {
      const todo = allowed();
      if (!todo) return;
      const { me, before, after, changed, roles } = todo;
      const { id, name } = before;
      if (after.admin !== before.admin) db.prepare("UPDATE accounts SET admin = ? WHERE id = ?").run(Number(after.admin), id);
      if (!after.admin) db.prepare("UPDATE accounts SET minecraftName = NULL, minecraftUuid = NULL WHERE id = ?").run(id);
      for (const [server, role] of roles) {
        if (role) setRole.run(id, server, role);
        else dropRole.run(id, server);
      }
      if (hash !== null) {
        // Whoever set it knows it.
        db.prepare("UPDATE accounts SET hash = ?, ownPassword = 0 WHERE id = ?").run(hash, id);
        forget(id);
      }
      end({ account: id });
      live.send({ type: "accounts" });
      if (before.minecraftName !== undefined && !after.admin) namesChanged(parts);
      log.add(me, accountChanged(name, changed, after));
    });
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/accounts/:id", { config: { access: "admin" } }, async (request, reply) => {
    sessions.change(({ end }) => {
      const { account: me } = askAgain(parts, request);
      const { id, name, admin, minecraftName } = someoneElse(me, request.params.id);
      if (admin) askAgain(parts, request, { confirmed: true });
      // Before the account takes them along, or nobody hears of it.
      end({ account: id });
      db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
      live.send({ type: "accounts" });
      if (minecraftName !== undefined) namesChanged(parts);
      log.add(me, { kind: "accountRemoved", account: name });
    });
    return reply.code(204).send();
  });

  /** For someone who lost their app and the recovery codes. */
  app.delete<{ Params: { id: string } }>("/api/accounts/:id/two-factor", { config: { access: "admin" } }, async (request, reply) => {
    sessions.change(({ end, forget }) => {
      const { account: me } = askAgain(parts, request);
      const { id, name, twoFactor } = someoneElse(me, request.params.id);
      if (!twoFactor) return;
      askAgain(parts, request, { confirmed: true });
      turnOff(db, id);
      end({ account: id });
      forget(id);
      live.send({ type: "accounts" });
      log.add(me, { kind: "twoFactorReset", account: name });
    });
    return reply.code(204).send();
  });

  app.post<{ Body: Typed & { id: string } }>("/api/owner", { config: { access: "owner" }, schema: questionOf("id", "password") }, async (request) => {
    const { id } = request.body;
    const allowed = () => {
      const { account: me } = askAgain(parts, request);
      const next = someoneElse(me, id);
      if (!next.admin) throw new Refusal("forbidden");
      // Someone else knows it and would be the owner too.
      if (!next.ownPassword) throw new Refusal("notOwnPassword");
      return { me, next };
    };
    // The owner sees all of this in the list, so no password is needed to tell.
    sessions.change(allowed);
    return withPassword(parts, request, request.body, () => {
      const { me, next } = allowed();
      db.prepare("UPDATE owner SET account = ? WHERE id = 1").run(next.id);
      // While they were the owner it counted for nothing, so it can be 0.
      db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(me.id);
      live.send({ type: "owner", id: next.id });
      log.add(me, { kind: "handedOver", account: next.name });
    });
  });
}
