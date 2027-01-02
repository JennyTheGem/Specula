import type { FastifyInstance } from "fastify";
import type { NewServer } from "../../shared/contract.ts";
import { askAgain } from "./auth/gate.ts";
import { LIMITS, needRoom } from "./disk.ts";
import { Refusal } from "./http/errors.ts";
import { checkNewServer, NEW_SERVER, withFolder, writeServer } from "./newServer.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";

/** How many commands a session may send in so many ms. */
const COMMANDS = { most: 10, time: 1000 };
const COMMAND = { type: "object", additionalProperties: false, required: ["command"], properties: { command: { type: "string" } } };
const SWITCH = { type: "object", additionalProperties: false, required: ["on"], properties: { on: { type: "boolean" } } };

/** Counts in memory. The function throws when this session has to wait. */
function commandLimit({ steady }: Pick<Parts, "steady">) {
  const sent = new Map<string, number[]>();
  return (session: string) => {
    const now = steady();
    for (const [key, times] of sent) {
      const left = times.filter((at) => now - at < COMMANDS.time);
      if (left.length) sent.set(key, left);
      else sent.delete(key);
    }
    const times = sent.get(session) ?? [];
    if (times.length >= COMMANDS.most) throw new Refusal("wait", Math.ceil(times[0] + COMMANDS.time - now));
    sent.set(session, [...times, now]);
  };
}

/** Adding and removing servers and the switch for a short disk, for overall admins. Starting and stopping one and its console, for whoever manages it. */
export function serverRoutes(app: FastifyInstance, parts: Parts) {
  const { db, sessions, log, live, control } = parts;
  const countCommand = commandLimit(parts);

  app.post<{ Body: NewServer }>("/api/servers", { config: { access: "admin" }, schema: { body: NEW_SERVER } }, async (request, reply) => {
    const values = request.body;
    checkNewServer(db, values);
    needRoom(parts.disk, LIMITS.server);
    await withFolder(parts, values.name, (id) =>
      sessions.change(() => {
        const { account } = askAgain(parts, request);
        writeServer(parts, id, values, checkNewServer(db, values));
        live.send({ type: "server", server: serverNow(parts, id) });
        log.add(account, { kind: "serverAdded" }, id);
      }),
    );
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/servers/:id", { config: { access: "admin" } }, async (request, reply) => {
    await control.remove(request.params.id, (how) => askAgain(parts, request, how).account);
    return reply.code(204).send();
  });

  for (const action of ["start", "stop", "restart"] as const) {
    // It takes minutes, so this only says that it has begun.
    app.post<{ Params: { server: string } }>(`/api/servers/:server/${action}`, { config: { access: { right: "manage" } } }, async (request) => {
      const { server } = request.params;
      const ask = () => askAgain(parts, request).account;
      if (action !== "stop") await control.checkImage(server, ask);
      return { state: control.power(server, action, ask) };
    });
  }

  app.put<{ Params: { server: string }; Body: { on: boolean } }>("/api/servers/:server/restartAfterCrash", { config: { access: { right: "manage" } }, schema: { body: SWITCH } }, async (request, reply) => {
    control.restartAfterCrash(request.params.server, request.body.on, () => askAgain(parts, request).account);
    return reply.code(204).send();
  });

  // All servers share the disk, so an admin of only this one may not.
  app.put<{ Params: { id: string }; Body: { on: boolean } }>("/api/servers/:id/stopOnLowDisk", { config: { access: "admin" }, schema: { body: SWITCH } }, async (request, reply) => {
    control.stopOnLowDisk(request.params.id, request.body.on, () => askAgain(parts, request).account);
    return reply.code(204).send();
  });

  /** As it was typed: one slash in front goes. */
  app.post<{ Params: { server: string }; Body: { command: string } }>("/api/servers/:server/command", { config: { access: { right: "manage" } }, schema: { body: COMMAND } }, async (request, reply) => {
    await control.command(request.params.server, request.body.command, () => {
      const { session, account } = askAgain(parts, request);
      countCommand(session.id);
      return account;
    });
    return reply.code(204).send();
  });
}
