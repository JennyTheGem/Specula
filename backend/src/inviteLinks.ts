import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { can } from "../../shared/access.ts";
import { isLinkPlan, MAX_LINKS, type LinkPlan, type MadeInvite } from "../../shared/joinLinks.ts";
import { accountOf, askAgain } from "./auth/gate.ts";
import type { Db } from "./db.ts";
import { newToken } from "./http/cookies.ts";
import { Refusal } from "./http/errors.ts";
import { hashOf } from "./joinLinks.ts";
import type { Parts } from "./parts.ts";
import { linksOf, serverNow } from "./servers.ts";
import { readSettings } from "./settings.ts";

/** Inside the change of an account, after its rights were written: its links go where it may not make them any more. all: everywhere, for one that goes or whose password someone else set. Returns the servers that lost some. */
export function endLinksOf(db: Db, id: string, all: boolean): string[] {
  const account = all ? null : accountOf(db, id);
  const lost = db.prepare<[string], string>("SELECT DISTINCT server FROM joinLinks WHERE maker = ?").pluck().all(id).filter((server) => !can(account, server, "players"));
  for (const server of lost) db.prepare("DELETE FROM joinLinks WHERE maker = ? AND server = ?").run(id, server);
  return lost;
}

const PLAN = {
  type: "object",
  additionalProperties: false,
  required: ["name", "lasts", "uses", "direct", "note"],
  properties: { name: { type: "string" }, lasts: { type: ["integer", "null"] }, uses: { type: ["integer", "null"] }, direct: { type: "boolean" }, note: { type: "string" } },
};

/** The links a team makes for people without Discord. */
export function inviteLinks(app: FastifyInstance, parts: Parts) {
  const { db, config, clock, sessions, log, live } = parts;
  const access = { right: "players" } as const;
  const tell = (server: string) => live.send({ type: "server", server: serverNow(parts, server) });
  const open = (server: string) => {
    if (!readSettings(db, server).join.links) throw new Refusal("linksOff");
    return linksOf(db, server, clock());
  };

  app.post<{ Params: { server: string }; Body: LinkPlan }>("/api/servers/:server/links", { config: { access }, schema: { body: PLAN } }, async (request): Promise<MadeInvite> => {
    const { params: { server }, body: plan } = request;
    return sessions.change(() => {
      const { account } = askAgain(parts, request);
      const { name, lasts, uses, direct, note } = plan;
      // Nothing puts people on the whitelist yet.
      if (!isLinkPlan(plan) || direct) throw new Refusal("invalid");
      if (open(server).length >= MAX_LINKS) throw new Refusal("full");
      const [id, token, now] = [randomUUID(), newToken(), clock()];
      db.prepare("INSERT INTO joinLinks (tokenHash, server, createdAt, until, id, name, uses, note, maker) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(hashOf(token), server, now, lasts === null ? null : now + lasts, id, name, uses, note, account.id);
      tell(server);
      log.add(account, { kind: "linkMade", direct, uses, lasts }, server);
      // Without a public address it is this computer, and the shield let only its own page through.
      return { id, address: `${config.publicUrl ?? request.headers.origin}/join/${token}` };
    });
  });

  app.delete<{ Params: { server: string; link: string } }>("/api/servers/:server/links/:link", { config: { access } }, async (request, reply) => {
    const { server, link } = request.params;
    sessions.change(() => {
      const { account } = askAgain(parts, request);
      const gone = open(server).find(({ id }) => id === link);
      // Someone was faster, or it is over.
      if (!gone) return;
      db.prepare("DELETE FROM joinLinks WHERE id = ?").run(gone.id);
      tell(server);
      log.add(account, { kind: "linkEnded", account: gone.by }, server);
    });
    return reply.code(204).send();
  });
}
