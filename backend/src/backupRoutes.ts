import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { can } from "../../shared/access.ts";
import { accountOf, askAgain } from "./auth/gate.ts";
import { Refusal } from "./http/errors.ts";
import { isLost } from "./live.ts";
import type { Parts } from "./parts.ts";

/** How long the address of a download works, in ms. */
export const OPENS = 60_000;
/** So many downloads of one account run at once, and so many of its addresses wait. One more ends the oldest. A browser opens 6 connections to one host, and the live data has one of them. */
export const MAX_DOWNLOADS = 5;
/** What stands behind such an address. session is the public id of who asked. endsAt by the steady clock. */
type Ticket = { session: string; account: string; server: string; backup: string; at: number; endsAt: number };
const hashOf = (token: string) => createHash("sha256").update(token).digest("base64");

/** The backups of a server, for whoever manages it. */
export function backupRoutes(app: FastifyInstance, parts: Parts) {
  const { backups, cookies, db, log, sessions, steady } = parts;
  /** By the hash of their token. A restart ends them all. */
  const tickets = new Map<string, Ticket>();
  const running = new Set<{ account: string; stop: () => void }>();

  /** Who asked for the address, as long as they may have the backup: session, password of their own, server, backup and right as they are now. By the cookie: after a new password a copy of the old one opens nothing. */
  function readerOf({ session, server, backup, at }: Ticket, request: FastifyRequest) {
    const row = sessions.read(cookies.read(request, "session"));
    const account = row?.id === session ? accountOf(db, row.account) : null;
    const there = db.prepare("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL").get(server) !== undefined;
    return there && backups.madeAt(server, backup) === at && account?.ownPassword && can(account, server, "manage") ? account : null;
  }

  app.delete<{ Params: { server: string; backup: string } }>("/api/servers/:server/backups/:backup", { config: { access: { right: "manage" } } }, async (request, reply) => {
    const { server, backup } = request.params;
    await backups.remove(server, backup, (how) => askAgain(parts, request, how).account);
    return reply.code(204).send();
  });

  app.post<{ Params: { server: string; backup: string } }>("/api/servers/:server/backups/:backup/download", { config: { access: { right: "manage" } } }, async (request) => {
    const { server, backup } = request.params;
    return sessions.change(() => {
      askAgain(parts, request);
      const at = backups.madeAt(server, backup);
      // Also when someone took the file away: the address would only lead to an error.
      if (at === undefined || !backups.hasFile(server, backup)) throw new Refusal("unknown");
      const { session, account } = askAgain(parts, request, { confirmed: true });
      const theirs = [...tickets].filter(([, ticket]) => ticket.account === account.id);
      if (theirs.length >= MAX_DOWNLOADS) tickets.delete(theirs[0][0]);
      const token = randomBytes(16).toString("base64url");
      tickets.set(hashOf(token), { session: session.id, account: account.id, server, backup, at, endsAt: steady() + OPENS });
      return { address: `/api/backups/${token}` };
    });
  });

  // Public for the gate, so that every refusal is the same: nobody learns what a token would have been good for. Without HEAD, which would use it up.
  app.get<{ Params: { token: string } }>("/api/backups/:token", { config: { access: "public" }, exposeHeadRoute: false }, async (request, reply) => {
    const key = hashOf(request.params.token);
    const ticket = tickets.get(key);
    if (!ticket || ticket.endsAt <= steady() || request.me?.session.id !== ticket.session) throw new Refusal("unknown");
    tickets.delete(key);
    const file = readerOf(ticket, request) && (await backups.open(ticket.server, ticket.backup));
    if (!file) throw new Refusal("unknown");
    const { raw } = reply;
    try {
      // No socket: an answer before it on this connection still runs, and this one would never hear that it hung up.
      if (!raw.socket || isLost({ response: raw })) throw new Refusal("unknown");
      sessions.change(() => {
        const account = readerOf(ticket, request);
        if (!account) throw new Refusal("unknown");
        log.add(account, { kind: "backupDownloaded", of: ticket.at }, ticket.server);
      });
    } catch (error) {
      await file.handle.close();
      throw error;
    }

    const content = file.handle.createReadStream(file.size ? { end: file.size - 1 } : {});
    const stop = () => {
      clearInterval(timer);
      running.delete(download);
      raw.destroy();
      content.destroy();
    };
    const download = { account: ticket.account, stop };
    const { idle, look, longest } = backups.times;
    const begun = steady();
    const timer = setInterval(() => {
      try {
        if (steady() - begun < longest && readerOf(ticket, request)) return;
      } catch (error) {
        process.emitWarning(error instanceof Error ? error : String(error));
      }
      stop();
    }, look).unref();
    const theirs = [...running].filter(({ account }) => account === ticket.account);
    if (theirs.length >= MAX_DOWNLOADS) theirs[0].stop();
    running.add(download);
    raw.setTimeout(idle, stop);
    raw.once("close", stop);
    // The limits above belong to this connection, so nothing else goes over it.
    return reply
      .headers({ "content-type": "application/gzip", "content-length": file.size, "content-disposition": `attachment; filename="${ticket.server}-${ticket.backup}.tar.gz"`, "accept-ranges": "none", connection: "close" })
      .send(content);
  });

  app.addHook("preClose", async () => {
    for (const { stop } of running) stop();
  });
}
