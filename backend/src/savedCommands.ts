import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { tidyCommand } from "../../shared/command.ts";
import { commandProblem, type CommandProblem, type CommandValues } from "../../shared/savedCommands.ts";
import { askAgain } from "./auth/gate.ts";
import { Refusal, type RefusalCode } from "./http/errors.ts";
import type { Parts } from "./parts.ts";
import { commandsOf, serverNow } from "./servers.ts";

const REFUSED: Record<CommandProblem, RefusalCode> = { name: "invalid", command: "invalid", long: "invalid", taken: "taken", full: "full", gone: "unknown" };
const text = { type: "string" };
const VALUES = { type: "object", additionalProperties: false, required: ["name", "command"], properties: { id: text, name: text, command: text } };

/** The buttons above the command line of a server, for whoever has its console. They only keep a text: running one is a normal command. */
export function savedCommands(app: FastifyInstance, parts: Parts) {
  const { db, config, sessions, log, live } = parts;
  const tell = (id: string) => live.send({ type: "server", server: serverNow(db, config, id) });

  /** With an id it changes that one, else it is new. */
  app.post<{ Params: { server: string }; Body: CommandValues }>("/api/servers/:server/commands", { config: { access: { right: "manage" } }, schema: { body: VALUES } }, async (request, reply) => {
    const { params: { server }, body } = request;
    sessions.change(() => {
      const { account } = askAgain(parts, request);
      // Only those of this server: the id of another one's command is gone.
      const saved = commandsOf(db, server);
      const problem = commandProblem(saved, body);
      if (problem) throw new Refusal(REFUSED[problem]);
      const old = saved.find(({ id }) => id === body.id);
      const [name, command] = [body.name.trim(), tidyCommand(body.command)];
      if (old?.name === name && old.command === command) return;
      db.prepare("INSERT INTO commands (id, server, name, command) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, command = excluded.command").run(old?.id ?? randomUUID(), server, name, command);
      tell(server);
      log.add(account, { kind: old ? "commandChanged" : "commandSaved", name }, server);
    });
    return reply.code(204).send();
  });

  app.delete<{ Params: { server: string; command: string } }>("/api/servers/:server/commands/:command", { config: { access: { right: "manage" } } }, async (request, reply) => {
    const { server, command } = request.params;
    sessions.change(() => {
      const { account } = askAgain(parts, request);
      const gone = commandsOf(db, server).find(({ id }) => id === command);
      // Someone was faster.
      if (!gone) return;
      db.prepare("DELETE FROM commands WHERE id = ?").run(gone.id);
      tell(server);
      log.add(account, { kind: "commandRemoved", name: gone.name }, server);
    });
    return reply.code(204).send();
  });
}
