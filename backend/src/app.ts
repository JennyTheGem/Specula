import Fastify, { type FastifyServerOptions } from "fastify";
import type { Db } from "./db.ts";

export function buildApp(db: Db, options: FastifyServerOptions = {}) {
  const app = Fastify(options);

  app.get("/api/health", () => {
    db.prepare("SELECT 1").get();
    return { ok: true };
  });

  return app;
}
