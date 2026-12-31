import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import type { BotReport } from "../../../shared/bot.ts";
import { STRICT } from "../app.ts";
import { StartError } from "../config.ts";
import { errors, Refusal, STATUS } from "../http/errors.ts";
import { notFound } from "../http/pages.ts";
import { shieldOptions } from "../http/shield.ts";
import type { Parts } from "../parts.ts";
import { keyFrom } from "../secretBox.ts";
import { REPORT } from "./state.ts";

const hashOf = (text: string) => createHash("sha256").update(text).digest();

/** Where the Discord bot connects, on a port of its own: none of the web routes is here, and none of these is there. Null without a BOT_SECRET. */
export function buildDoor({ config, bot }: Parts, options: FastifyServerOptions = {}) {
  const { botSecret, secretKey } = config;
  if (!botSecret) return null;
  keyFrom(botSecret, 'take it out of .env and run "npm run make-key".', "BOT_SECRET");
  if (botSecret === secretKey) throw new StartError('BOT_SECRET is the same as SECRET_KEY, and the bot must never have that one: take BOT_SECRET out of .env and run "npm run make-key".');

  const right = hashOf(`Bearer ${botSecret}`);
  const refusal = ({ headers }: FastifyRequest) => {
    if (!timingSafeEqual(hashOf(headers.authorization ?? ""), right)) return "signedOut";
    // Only browsers send it.
    return headers.origin === undefined ? null : "forbidden";
  };

  const door = Fastify({
    ...STRICT,
    ...shieldOptions(config),
    // An address it cannot read, such as /%. No hook runs for it.
    frameworkErrors(_error, request, reply: FastifyReply) {
      const error = refusal(request) ?? "unknown";
      reply.header("cache-control", "no-store").code(STATUS[error]).send({ error });
    },
    ...options,
  });
  // Only JSON.
  door.removeContentTypeParser("text/plain");
  // Node would answer such a call itself, before the secret is checked.
  door.server.on("checkExpectation", (request, response) => door.server.emit("request", request, response));

  // Before the body is read, and for addresses without a route too.
  door.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const error = refusal(request);
    if (error) throw new Refusal(error);
  });

  // Without HEAD: it would stay open. The log has no line when it closes.
  door.get("/stream", { exposeHeadRoute: false, logLevel: "warn" }, async (_request, reply) => reply.header("content-type", "application/x-ndjson").send(bot.open(reply.raw)));
  door.addHook("preClose", async () => bot.close());

  // Only one body is kept while it comes: a newer report ends the older.
  let coming: IncomingMessage | undefined;
  const onRequest = async ({ raw }: FastifyRequest) => {
    if (coming && !coming.complete) coming.destroy();
    coming = raw;
  };
  door.put<{ Body: BotReport }>("/state", { ...REPORT, onRequest }, async (request, reply) => {
    bot.report(request.body);
    return reply.code(204).send();
  });

  notFound(door);
  errors(door);
  return door;
}
