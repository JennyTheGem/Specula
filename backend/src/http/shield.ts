import type { FastifyInstance, FastifyRequest, FastifyServerOptions } from "fastify";
import type { Config } from "../config.ts";
import type { Parts } from "../parts.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** Where the request comes from, in the form of addressForm. Behind a proxy the forwarded one. */
    address: string;
  }
}

/** What the log writes. Never the address that was called: it can hold the token of a link. Only main.ts turns the log on. */
export const LOGGER = {
  serializers: { req: ({ method, ip, routeOptions }: FastifyRequest) => ({ method, address: ip, route: routeOptions.url }) },
};

/** What Fastify needs at its start: time limits, the answer to addresses it cannot read. Nothing yet. */
export const shieldOptions = (_config: Config): FastifyServerOptions => ({});

/** Headers on every answer, and which Host, Origin and address may call. Only sets the address yet. */
export function shield(app: FastifyInstance, _parts: Parts) {
  app.decorateRequest("address", "");
  app.addHook("onRequest", async (request) => {
    request.address = request.ip;
  });
}
