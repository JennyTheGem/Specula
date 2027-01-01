import type { FastifyInstance } from "fastify";
import { mayChange } from "../../shared/access.ts";
import type { Account } from "../../shared/contract.ts";
import { accountOf, askAgain } from "./auth/gate.ts";
import { questionOf, withPassword, type Typed } from "./auth/signIn.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import type { Parts } from "./parts.ts";

/** The account of someone else that `me` may change. */
export function someoneElse(db: Db, me: Account, id: string) {
  const other = accountOf(db, id);
  if (!other) throw new Refusal("unknown");
  if (!mayChange(me, other)) throw new Refusal("forbidden");
  return other;
}

/** Makes `next` the main owner, and the last one another owner. Call it in the transaction that looked at both. */
export function passOn(db: Db, next: string, last: string) {
  db.prepare("UPDATE owner SET account = ? WHERE id = 1").run(next);
  db.prepare("UPDATE accounts SET coOwner = 0 WHERE id = ?").run(next);
  // While they were the main owner admin counted for nothing, so it can be 0.
  db.prepare("UPDATE accounts SET admin = 1, coOwner = 1 WHERE id = ?").run(last);
}

/** Who is the main owner and who another owner. All of it needs the password in the same call. */
export function owners(app: FastifyInstance, parts: Parts) {
  const { db, sessions, log, live } = parts;
  const mark = db.prepare("UPDATE accounts SET coOwner = ? WHERE id = ?");
  const ABOUT = { config: { access: "owner" as const }, schema: questionOf("id", "password") };
  type About = { Body: Typed & { id: string } };

  /** Someone who can become an owner. */
  const candidate = (me: Account, id: string) => {
    const next = someoneElse(db, me, id);
    if (!next.admin) throw new Refusal("forbidden");
    // Someone else knows it and would be an owner too.
    if (!next.ownPassword) throw new Refusal("notOwnPassword");
    return next;
  };

  app.post<About>("/api/owner", ABOUT, async (request) => {
    const { id } = request.body;
    // The main owner sees all of this in the list, so no password is needed to tell.
    sessions.change(() => candidate(askAgain(parts, request).account, id));
    return withPassword(parts, request, request.body, (_, { account: me }) => {
      const next = candidate(me, id);
      passOn(db, next.id, me.id);
      live.send({ type: "owner", id: next.id });
      log.add(me, { kind: "handedOver", account: next.name });
    });
  });

  app.post<About>("/api/owners", ABOUT, async (request) => {
    const { id } = request.body;
    sessions.change(() => candidate(askAgain(parts, request).account, id));
    return withPassword(parts, request, request.body, ({ end }, { account: me }) => {
      const next = candidate(me, id);
      if (next.coOwner) return;
      mark.run(1, next.id);
      end({ account: next.id });
      live.send({ type: "accounts" });
      log.add(me, { kind: "ownerGiven", account: next.name });
    });
  });

  app.post<About>("/api/owners/take", ABOUT, async (request) => {
    const { id } = request.body;
    sessions.change(() => someoneElse(db, askAgain(parts, request).account, id));
    return withPassword(parts, request, request.body, ({ end }, { account: me }) => {
      const other = someoneElse(db, me, id);
      if (!other.coOwner) return;
      mark.run(0, other.id);
      end({ account: other.id });
      live.send({ type: "accounts" });
      log.add(me, { kind: "ownerTaken", account: other.name });
    });
  });

  app.post<{ Body: Typed }>("/api/owners/giveUp", { config: { access: "coOwner", ownForm: true }, schema: questionOf("account", "password") }, (request) =>
    withPassword(parts, request, request.body, ({ end }, { account: me, session }) => {
      mark.run(0, me.id);
      end({ account: me.id, except: session.id });
      live.send({ type: "accounts" });
      log.add(me, { kind: "ownerGivenUp", account: me.name });
    }),
  );
}
