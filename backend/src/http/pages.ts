import type { FastifyInstance } from "fastify";
import type { Parts } from "../parts.ts";
import { Refusal } from "./errors.ts";

/** The built frontend. No route yet. */
export function pages(_app: FastifyInstance, _parts: Parts) {}

/** The answer to an address nothing else took. */
export function notFound(app: FastifyInstance) {
  app.setNotFoundHandler(async () => {
    throw new Refusal("unknown");
  });
}
