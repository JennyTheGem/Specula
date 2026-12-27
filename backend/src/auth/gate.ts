import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Right } from "../../../shared/access.ts";
import type { Account } from "../../../shared/contract.ts";
import { Refusal } from "../http/errors.ts";
import { notBuilt } from "../notBuilt.ts";
import type { Parts } from "../parts.ts";
import type { SessionRow } from "./sessions.ts";

/** Who may call a route. */
export type RouteAccess =
  | "public"
  /** Only before the setup is done, without a code. */
  | "setupOpen"
  /** Only before the setup is done, with the code accepted. */
  | "setup"
  /** As setup before it is done, afterwards admins. */
  | "setupOrAdmin"
  /** Any account that is signed in. */
  | "account"
  /** Only for GET /api/events, which answers without a session too. */
  | "stream"
  | "admin"
  /** For a route with :server. */
  | { right: Right };

export type Me = { session: SessionRow; account: Account };

declare module "fastify" {
  interface FastifyContextConfig {
    access: RouteAccess;
  }
  interface FastifyRequest {
    /** Who asks, null for nobody. Only for reading: a change calls askAgain. */
    me: Me | null;
  }
}

/** The one gate: every route needs an access, and nobody else gets in. Has to be the first thing in the app, it does not see routes added before it. */
export function gate(app: FastifyInstance, _parts: Parts) {
  app.decorateRequest("me", null);
  // Until it is built it only knows the health check.
  app.addHook("onRequest", async ({ routeOptions }) => {
    if (routeOptions.url !== "/api/health") throw new Refusal("forbidden");
  });
}

/** Session, account and right of this request as they are now, or it throws the Refusal. Call it first inside sessions.change. confirmed: also asks for the password when it was typed too long ago. */
export function askAgain(_parts: Parts, _request: FastifyRequest, _options: { confirmed?: boolean } = {}): Me {
  return notBuilt();
}

/** Whether there is an owner. */
export function isSetUp(_parts: Parts): boolean {
  return notBuilt();
}
