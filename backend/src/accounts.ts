import type { FastifyInstance } from "fastify";
import type { OpenSession } from "../../shared/contract.ts";
import { askAgain } from "./auth/gate.ts";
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
