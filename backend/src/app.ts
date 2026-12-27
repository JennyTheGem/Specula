import Fastify, { type FastifyError, type FastifyServerOptions } from "fastify";
import type { Db } from "./db.ts";

export function buildApp(db: Db, options: FastifyServerOptions = {}) {
  const app = Fastify(options);

  // The text of an inner error can hold paths and names from the host. Only the log gets it, also when a library such as the Docker client sets its own status. To refuse something, a route sends its answer.
  app.setErrorHandler((error: FastifyError | null, request, reply) => {
    const status = error?.statusCode ?? 500;
    if (status >= 400 && status < 500 && error?.code?.startsWith("FST_")) return reply.send(error);
    request.log.error(error);
    return reply.code(500).send({ error: "Something went wrong" });
  });

  app.get("/api/health", () => {
    db.prepare("SELECT 1").get();
    return { ok: true };
  });

  return app;
}
