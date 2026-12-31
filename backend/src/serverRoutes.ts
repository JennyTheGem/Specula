import type { FastifyInstance } from "fastify";
import type { NewServer } from "../../shared/contract.ts";
import { askAgain } from "./auth/gate.ts";
import { checkNewServer, NEW_SERVER, withFolder, writeServer } from "./newServer.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";

/** Adding and removing servers, for overall admins. */
export function serverRoutes(app: FastifyInstance, parts: Parts) {
  const { db, config, sessions, log, live, control } = parts;

  app.post<{ Body: NewServer }>("/api/servers", { config: { access: "admin" }, schema: { body: NEW_SERVER } }, async (request, reply) => {
    const values = request.body;
    checkNewServer(db, values);
    await withFolder(parts, values.name, (id) =>
      sessions.change(() => {
        const { account } = askAgain(parts, request);
        writeServer(parts, id, values, checkNewServer(db, values));
        live.send({ type: "server", server: serverNow(db, config, id) });
        log.add(account, { kind: "serverAdded" }, id);
      }),
    );
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/servers/:id", { config: { access: "admin" } }, async (request, reply) => {
    await control.remove(request.params.id, (how) => askAgain(parts, request, how).account);
    return reply.code(204).send();
  });
}
