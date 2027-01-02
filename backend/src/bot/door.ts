import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { BOT_LIMITS, type BotReport, type LinkWish, type MadeLink, type OwnReport } from "../../../shared/bot.ts";
import { STRICT } from "../app.ts";
import { isInDocker, StartError } from "../config.ts";
import { errors, Refusal, STATUS } from "../http/errors.ts";
import { notFound } from "../http/pages.ts";
import { shieldOptions } from "../http/shield.ts";
import { LINK_WISH, makeLink } from "../joinLinks.ts";
import type { Parts } from "../parts.ts";
import { keyFrom } from "../secretBox.ts";
import { OWN_REPORT } from "./channels.ts";
import { TOLD } from "./messages.ts";
import { REPORT } from "./state.ts";

/** Reading a large report holds up the pages, so after each one the next is not looked at for a while: so long after a refused one, which an honest bot never sends, and after the largest, else by its size. */
export const REPORT_PAUSE = 10_000;

const hashOf = (text: string) => createHash("sha256").update(text).digest();

/** Where the Discord bot connects, on a port of its own: none of the web routes is here, and none of these is there. Null without a BOT_SECRET. */
export function buildDoor(parts: Parts, options: FastifyServerOptions = {}) {
  const { config, bot, sessions, steady } = parts;
  const { botSecret, secretKey } = config;
  if (!botSecret) return null;
  const makeKey = isInDocker() ? "npm run docker" : "npm run make-key";
  keyFrom(botSecret, `take it out of .env and run "${makeKey}".`, "BOT_SECRET");
  if (botSecret === secretKey) throw new StartError(`BOT_SECRET is the same as SECRET_KEY, and the bot must never have that one: take BOT_SECRET out of .env and run "${makeKey}".`);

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
  let nextReport = 0;
  const onRequest = async ({ raw }: FastifyRequest) => {
    // The last one came whole and is not read yet: only someone who sends without waiting for the answer gets here.
    if (coming?.complete) {
      coming = undefined;
      nextReport = steady() + REPORT_PAUSE;
    }
    const waitFor = Math.ceil(nextReport - steady());
    if (waitFor > 0) throw new Refusal("wait", waitFor);
    coming?.destroy();
    coming = raw;
  };
  const onSend = async ({ raw, body }: FastifyRequest, { statusCode }: FastifyReply) => {
    // One that waits or never came whole was not read.
    if (raw !== coming) return;
    coming = undefined;
    if (raw.errored) return;
    const refused = statusCode >= 400 && statusCode < 500 && statusCode !== STATUS.oldToken;
    // With an outage all that is saved is read too, however short the report.
    const isLong = refused || (body as { away?: string[] }).away?.length;
    const size = Number((!isLong && raw.headers["content-length"]) || BOT_LIMITS.report);
    nextReport = steady() + (REPORT_PAUSE * size) / BOT_LIMITS.report;
  };
  door.put<{ Body: BotReport }>("/state", { ...REPORT, onRequest, onSend }, async (request, reply) => {
    bot.report(request.body);
    return reply.code(204).send();
  });

  door.put<{ Body: OwnReport }>("/channels", OWN_REPORT, async (request, reply) => {
    sessions.change(() => bot.keepChannel(request.body));
    return reply.code(204).send();
  });

  door.put<{ Body: { id: number } }>("/told", TOLD, async (request, reply) => {
    sessions.change(() => bot.toldPlayer(request.body.id));
    return reply.code(204).send();
  });

  door.post<{ Body: LinkWish }>("/link", LINK_WISH, async ({ body }): Promise<MadeLink> => makeLink(parts, body));

  notFound(door);
  errors(door, parts.disk.failed);
  return door;
}
