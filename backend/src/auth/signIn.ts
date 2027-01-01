import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CodeNeeded, Session, SignedIn } from "../../../shared/contract.ts";
import { LASTS } from "../http/cookies.ts";
import { Refusal } from "../http/errors.ts";
import type { Parts } from "../parts.ts";
import { accountOf, askAgain, isSetUp, type Me } from "./gate.ts";
import type { Outcome, Who } from "./limits.ts";
import { samePassword } from "./passwords.ts";
import type { Changing } from "./sessions.ts";
import { makeTicket } from "./tickets.ts";
import { findCode, isOn, kindOf } from "./twoFactor.ts";

/** Longer than any real one, also with letters typed as two characters. */
export const TYPED = { type: "string", maxLength: 1000 };
export const bodyOf = (...names: string[]) => ({ body: { type: "object", additionalProperties: false, required: names, properties: Object.fromEntries(names.map((name) => [name, TYPED])) } });

/** What a question for the password gets. With two-factor on the code has to be there too. */
export type Typed = { password: string; code?: string };
/** The body of such a question: these fields, and maybe a code. */
export function questionOf(...names: string[]) {
  const { body } = bodyOf(...names);
  return { body: { ...body, properties: { ...body.properties, code: TYPED } } };
}

type Stored = { id: string; name: string; hash: string };
const hashOf = ({ db }: Parts, id: string) => db.prepare<[string], string>("SELECT hash FROM accounts WHERE id = ?").pluck().get(id);

export const answerFor = (parts: Parts, { session, account }: Me): SignedIn => ({ status: "signedIn", account, confirmedFor: parts.sessions.confirmedFor(session) });

/** Counts one try and tells the limits in any case how it ended. work calls ended with it. A wrong one in a session is written down, and the last one ends the session. */
export async function tryOnce<T>({ db, limits, sessions, log }: Parts, who: Who, work: (ended: (outcome: Outcome) => void) => Promise<T>): Promise<T> {
  // Read now, both can be gone when it was wrong.
  const session = "session" in who ? sessions.byId(who.session) : null;
  const account = session && accountOf(db, session.account);
  const attempt = limits.begin(who);
  if (!attempt.done) throw new Refusal("wait", attempt.waitFor);
  let outcome = "none" as Outcome;
  let result: T;
  try {
    result = await work((how) => (outcome = how));
  } catch (error) {
    attempt.done(outcome);
    throw error;
  }
  const { over } = attempt.done(outcome);
  if (account && outcome === "wrong") {
    sessions.change(({ end }) => {
      log.add(account, { kind: "passwordWrong" });
      if (!over) return;
      end({ id: session.id });
      log.add(account, { kind: "triedTooOften" });
    });
    if (over) throw new Refusal("signedOut");
  }
  return result;
}

/** Runs change once the own password was typed right, and with two-factor on a code too. Then the session counts as confirmed. Everything is read again after the slow hash. before: what is slow too and only happens when both are right. Returns the new confirmedFor, or null when one of them is wrong, never which.
 * A code is used up as soon as both are right, also when the call then fails: one that was sent never counts a second time. */
export async function withPassword(parts: Parts, request: FastifyRequest, { password, code = "" }: Typed, change: (changing: Changing, me: Me) => void, before?: () => Promise<void>): Promise<number | null> {
  const { db, passwords, sessions } = parts;
  const { session, account, name, hash, twoFactor } = sessions.change(() => {
    const me = askAgain(parts, request);
    return { session: me.session.id, account: me.account.id, name: me.account.name, hash: hashOf(parts, me.account.id)!, twoFactor: isOn(db, me.account.id) };
  });
  return tryOnce(parts, { session, account, ...(twoFactor && { code: kindOf(code) }) }, async (ended) => {
    const right = await passwords.check(password, hash, "known");
    const both = sessions.change(() => {
      // Looked up in any case, or the time would tell that the password was right.
      const use = twoFactor ? findCode(parts, { id: account, name }, code) : () => {};
      if (!right || !use) return false;
      askAgain(parts, request);
      if (hashOf(parts, account) !== hash) return false;
      use();
      return true;
    });
    if (!both) {
      ended("wrong");
      return null;
    }
    ended("right");
    await before?.();
    const left = sessions.change((changing) => {
      const me = askAgain(parts, request);
      // Turned on meanwhile: nobody asked for a code.
      if (hashOf(parts, me.account.id) !== hash || (!twoFactor && isOn(db, account))) return null;
      changing.confirm(me.session.id);
      change(changing, me);
      return sessions.confirmedFor(sessions.byId(me.session.id)!);
    });
    ended(left === null ? "wrong" : "finished");
    return left;
  });
}

/** The end of every sign in, inside its change: the session this browser had ends, a new one opens. */
export function enter(parts: Parts, request: FastifyRequest, { open, end, remember }: Changing, { id, name }: { id: string; name: string }) {
  const { db, cookies, sessions, log, live } = parts;
  const before = sessions.read(cookies.read(request, "session"));
  if (before) end({ id: before.id });
  const { id: session, token } = open(id, { address: request.address, userAgent: request.headers["user-agent"] ?? "" });
  const known = remember(id, cookies.read(request, "known"));
  live.tell(id, { type: "sessions" });
  log.add({ id, name }, { kind: "signIn" });
  return { token, known, answer: answerFor(parts, { session: sessions.byId(session)!, account: accountOf(db, id)! }) };
}
export function letIn({ cookies }: Parts, reply: FastifyReply, { token, known, answer }: ReturnType<typeof enter>) {
  cookies.set(reply, "session", token);
  cookies.set(reply, "known", known);
  return answer;
}

/** Gives this browser the new token of its session. What is open with the old one ends once it can have the new one, or it would connect again with the old. */
export function giveRenewed({ cookies, clock, live }: Parts, reply: FastifyReply, token: string, until: number) {
  if (reply.raw.destroyed) live.look();
  else reply.raw.once("close", () => live.look());
  cookies.set(reply, "session", token, until - clock());
}

/** The routes for the own session: who am I, sign in, sign out, confirm and change the password. */
export function signIn(app: FastifyInstance, parts: Parts) {
  const { db, cookies, passwords, sessions, log, live } = parts;
  const byName = db.prepare<[string], Stored>("SELECT id, name, hash FROM accounts WHERE name = ?");

  app.get("/api/session", { config: { access: "public" } }, async ({ me }): Promise<Session> => {
    if (me) return answerFor(parts, me);
    return { status: isSetUp(parts) ? "signedOut" : "setup" };
  });

  app.post<{ Body: { name: string; password: string } }>("/api/session", { config: { access: "public" }, schema: bodyOf("name", "password") }, async (request, reply): Promise<SignedIn | CodeNeeded | null> => {
    // No account yet, so no work for strangers.
    if (!isSetUp(parts)) return null;
    const { name, password } = request.body;
    const stored = byName.get(name);
    const knownBrowser = stored ? sessions.knownBrowser(cookies.read(request, "known"), stored.id) : null;
    const place = knownBrowser ? "known" : "stranger";

    return tryOnce(parts, stored && knownBrowser ? { knownBrowser, account: stored.id } : { address: request.address, name }, async (ended) => {
      const right = await (stored ? passwords.check(password, stored.hash, place) : passwords.checkNothing(password, place));
      const failed = () => {
        ended("wrong");
        // Never the typed name: people type their password there by mistake.
        log.add(stored ? { id: stored.id, name: stored.name } : "unknown", { kind: "signInFailed" });
        return null;
      };
      if (!stored || !right) return failed();
      ended("right");
      // A full queue is no reason to refuse the sign in, the next one tries again.
      const newHash = passwords.needsRehash(stored.hash) ? await passwords.hash(password, place).catch(() => null) : null;
      const opened = sessions.change((changing) => {
        if (hashOf(parts, stored.id) !== stored.hash) return null;
        if (newHash) db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(newHash, stored.id);
        // Nothing else changes before the code was right: no session ends, no counter is cleared, no browser is remembered.
        if (isOn(db, stored.id)) return makeTicket(parts, stored.id, newHash ?? stored.hash, cookies.read(request, "ticket"));
        return enter(parts, request, changing, stored);
      });
      if (!opened) return failed();
      if (typeof opened === "string") {
        cookies.set(reply, "ticket", opened);
        return { status: "code", expiresIn: LASTS.ticket };
      }
      ended("finished");
      return letIn(parts, reply, opened);
    });
  });

  app.delete("/api/session", { config: { access: "public" } }, async (request, reply) => {
    sessions.change(({ end }) => {
      const session = sessions.read(cookies.read(request, "session"));
      if (!session) return;
      const { id, name } = accountOf(db, session.account)!;
      end({ id: session.id });
      log.add({ id, name }, { kind: "signOut" });
    });
    cookies.clear(reply, "session");
    return reply.code(204).send();
  });

  app.post<{ Body: Typed }>("/api/session/confirm", { config: { access: "account", ownForm: true }, schema: questionOf("account", "password") }, (request) => withPassword(parts, request, request.body, () => {}));

  app.post<{ Body: { current: string; next: string; code?: string } }>("/api/session/password", { config: { access: "account", givenPassword: true, ownForm: true }, schema: questionOf("account", "current", "next") }, async (request, reply) => {
    const { current, next, code } = request.body;
    const { name } = sessions.change(() => askAgain(parts, request)).account;
    const problem = passwords.problem(next, name);
    if (problem) throw new Refusal(problem);
    let hash = "";
    let until = 0;
    let tokens = { session: "", known: "" };
    const left = await withPassword(
      parts,
      request,
      { password: current, code },
      ({ end, renew, forget, remember }, { session, account }) => {
        db.prepare("UPDATE accounts SET hash = ?, ownPassword = 1 WHERE id = ?").run(hash, account.id);
        end({ account: account.id, except: session.id });
        // Whoever has a copy of this browser's cookies is out too.
        forget(account.id);
        tokens = { session: renew(session.id), known: remember(account.id, cookies.read(request, "known")) };
        until = session.signedInAt + LASTS.session;
        live.tell(account.id, { type: "password", own: true });
        live.send({ type: "accounts" });
        log.add({ id: account.id, name: account.name }, { kind: "passwordChanged" });
      },
      async () => {
        // Else ownPassword could say that nobody else knows it.
        if (samePassword(current, next)) throw new Refusal("same");
        hash = await passwords.hash(next, "known");
      },
    );
    if (left === null) return null;
    giveRenewed(parts, reply, tokens.session, until);
    cookies.set(reply, "known", tokens.known);
    return left;
  });
}
