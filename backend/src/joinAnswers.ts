import type { FastifyInstance } from "fastify";
import { isServerName } from "../../shared/playerName.ts";
import { askAgain } from "./auth/gate.ts";
import { object } from "./bot/state.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import { askProblem } from "./joinLinks.ts";
import { closeRequests, openRequest, takeRequest } from "./joinRequests.ts";
import type { Parts } from "./parts.ts";
import { serverNow, whitelistOf } from "./servers.ts";
import { putOn } from "./whitelist.ts";

type Asked = NonNullable<ReturnType<typeof openRequest>>;

/** Who asked stays with the player. Someone from a link of the team is nobody in Discord, so an older one stays. It also does for a player who was on the list already: a stranger can ask for them. */
function keepPerson(db: Db, server: string, { uuid, name, discordId, discordName }: Asked, wasOn: boolean) {
  if (discordId !== null) db.prepare(`INSERT OR ${wasOn ? "IGNORE" : "REPLACE"} INTO discordNames (server, uuid, name, discordId, discordName) VALUES (?, ?, ?, ?, ?)`).run(server, uuid, name, discordId, discordName);
}

/** Accepting and declining a request to join, for whoever has the right to answer there. */
export function joinAnswers(app: FastifyInstance, parts: Parts) {
  const { db, config, steady, log, live, whitelist } = parts;
  type Route = { Params: { server: string; request: string }; Body: { accept: boolean } };

  app.post<Route>("/api/servers/:server/requests/:request", { config: { access: { right: "answer" } }, schema: { body: object({ accept: { type: "boolean" } }) } }, async (request, reply) => {
    const came = steady();
    const { server, request: id } = request.params;
    const tell = () => live.send({ type: "server", server: serverNow(db, config, server) });
    const listed = (uuid: string) => whitelistOf(db, server).find((one) => one.uuid === uuid);

    const accept = () => {
      askAgain(parts, request);
      const asked = openRequest(db, server, id);
      if (!asked) throw new Refusal("gone");
      const check = () => {
        if (askProblem(parts, { server, ...asked }, asked) === "refused") throw new Refusal("banned");
      };
      check();
      // On the list already, maybe under a newer name: that one stays.
      const on = listed(asked.uuid);
      const name = on && isServerName(on.name) ? on.name : asked.name;
      const done = () => {
        // The game can have taken seconds.
        const { account } = askAgain(parts, request);
        check();
        closeRequests(db, server, [asked.uuid]);
        keepPerson(db, server, { ...asked, name }, on !== undefined);
        log.add(account, { kind: "accepted", player: name }, server);
        // Here the answer page of a link hears it, and the bot.
      };
      if (!on) return putOn(parts, server, asked, done);
      done();
      tell();
      return null;
    };
    const decline = () => {
      const { account } = askAgain(parts, request);
      const asked = takeRequest(db, server, id);
      if (!asked) throw new Refusal("gone");
      log.add(account, { kind: "declined", player: asked.name }, server);
      // Here the answer page of a link hears it, and the bot.
      tell();
    };

    // Declining waits too, or someone could be declined while they are being put on the list.
    await (request.body.accept ? whitelist.change(server, accept, came) : whitelist.between(server, decline, came));
    return reply.code(204).send();
  });
}
