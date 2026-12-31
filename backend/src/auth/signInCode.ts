import type { FastifyInstance } from "fastify";
import type { SignedIn } from "../../../shared/contract.ts";
import { Refusal } from "../http/errors.ts";
import type { Parts } from "../parts.ts";
import { bodyOf, enter, letIn, tryOnce } from "./signIn.ts";
import { clearOld, countWrongCode, readTicket, useTicket } from "./tickets.ts";
import { findCode, kindOf } from "./twoFactor.ts";

/** How often tickets that ran out are cleared. */
const CLEAR = 60_000;

/** The second step of a sign in with two-factor on. */
export function signInCode(app: FastifyInstance, parts: Parts) {
  const { db, cookies, sessions } = parts;

  /** null for a wrong code, expired when the password has to be typed again. */
  app.post<{ Body: { code: string } }>("/api/session/code", { config: { access: "public" }, schema: bodyOf("code") }, async (request, reply): Promise<SignedIn | null> => {
    const { code } = request.body;
    const token = cookies.read(request, "ticket");
    const ticketNow = () => {
      const ticket = readTicket(parts, token);
      if (ticket) return ticket;
      if (token !== null) cookies.clear(reply, "ticket");
      throw new Refusal("expired");
    };
    const { account, name } = ticketNow();
    const browser = sessions.knownBrowser(cookies.read(request, "known"), account);
    return tryOnce(parts, { codeOf: name, browser, code: kindOf(code) }, async (ended) => {
      const entered = sessions.change((changing) => {
        const ticket = ticketNow();
        const person = { id: account, name };
        const use = findCode(parts, person, code);
        if (!use) {
          countWrongCode(parts, ticket);
          return null;
        }
        use();
        useTicket(db, ticket);
        return enter(parts, request, changing, person);
      });
      if (!entered) {
        ended("wrong");
        return null;
      }
      ended("finished");
      cookies.clear(reply, "ticket");
      return letIn(parts, reply, entered);
    });
  });

  // The log has to tell of a right password also when nobody ever comes back with a code.
  const timer = setInterval(() => {
    try {
      if (db.open) clearOld(parts);
    } catch (error) {
      // Such as a full disk: the next round tries again.
      process.emitWarning(error instanceof Error ? error : String(error));
    }
  }, CLEAR).unref();
  app.addHook("onClose", async () => clearInterval(timer));
}
