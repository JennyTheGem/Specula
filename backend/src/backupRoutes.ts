import type { FastifyInstance } from "fastify";
import { askAgain } from "./auth/gate.ts";
import type { Parts } from "./parts.ts";

/** The backups of a server, for whoever manages it. */
export function backupRoutes(app: FastifyInstance, parts: Parts) {
  const { backups } = parts;

  app.delete<{ Params: { server: string; backup: string } }>("/api/servers/:server/backups/:backup", { config: { access: { right: "manage" } } }, async (request, reply) => {
    const { server, backup } = request.params;
    await backups.remove(server, backup, (how) => askAgain(parts, request, how).account);
    return reply.code(204).send();
  });
}
