import { maxHeaderSize } from "node:http";
import Fastify, { type FastifyServerOptions } from "fastify";
import { accounts, ownSessions } from "./accounts.ts";
import { activity } from "./activity.ts";
import { gate } from "./auth/gate.ts";
import { ownTwoFactor } from "./auth/ownTwoFactor.ts";
import { signIn } from "./auth/signIn.ts";
import { signInCode } from "./auth/signInCode.ts";
import { backupRoutes } from "./backupRoutes.ts";
import { bans } from "./bans.ts";
import { calls } from "./calls.ts";
import { discord } from "./discord.ts";
import { diskSpace } from "./diskSpace.ts";
import { errors } from "./http/errors.ts";
import { notFound, pages } from "./http/pages.ts";
import { shield, shieldOptions } from "./http/shield.ts";
import { events } from "./live.ts";
import { kicks } from "./kicks.ts";
import { maintenance } from "./maintenance.ts";
import { minecraftName } from "./minecraftName.ts";
import { operators } from "./operators.ts";
import { owners } from "./owners.ts";
import { inviteLinks } from "./inviteLinks.ts";
import { joinAnswers } from "./joinAnswers.ts";
import { joinLinks } from "./joinLinks.ts";
import { joinRequests } from "./joinRequests.ts";
import type { Parts } from "./parts.ts";
import { playHours } from "./playHours.ts";
import { playerPage } from "./playerPage.ts";
import { savedCommands } from "./savedCommands.ts";
import { serverRoutes } from "./serverRoutes.ts";
import { serverSettings } from "./serverSettings.ts";
import { setup } from "./setup.ts";
import { faces } from "./skins.ts";
import { whitelist } from "./whitelist.ts";

/** Without them Fastify turns "true" into true and drops unknown fields without a word. */
export const STRICT = { bodyLimit: 64 * 1024, ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } } satisfies FastifyServerOptions;

/** The order counts: the shield refuses before the gate reads a session, and the gate sees only the routes after it. */
export function buildApp(parts: Parts, options: FastifyServerOptions = {}) {
  // No address is too long for its route: a broken link gets the answer of an unknown one.
  const app = Fastify({ ...STRICT, ...shieldOptions(parts.config), routerOptions: { maxParamLength: maxHeaderSize }, ...options });
  // Only JSON.
  app.removeContentTypeParser("text/plain");

  shield(app, parts);
  gate(app, parts);

  app.get("/api/health", { config: { access: "public" } }, () => {
    parts.db.prepare("SELECT 1").get();
    return { ok: true };
  });
  signIn(app, parts);
  signInCode(app, parts);
  ownTwoFactor(app, parts);
  setup(app, parts);
  ownSessions(app, parts);
  minecraftName(app, parts);
  accounts(app, parts);
  owners(app, parts);
  serverSettings(app, parts);
  discord(app, parts);
  calls(app, parts);
  diskSpace(app, parts);
  faces(app, parts);
  serverRoutes(app, parts);
  backupRoutes(app, parts);
  savedCommands(app, parts);
  joinLinks(app, parts);
  inviteLinks(app, parts);
  joinRequests(app, parts);
  joinAnswers(app, parts);
  whitelist(app, parts);
  bans(app, parts);
  kicks(app, parts);
  operators(app, parts);
  maintenance(app, parts);
  playHours(app, parts);
  playerPage(app, parts);
  activity(app, parts);
  events(app, parts);
  pages(app, parts);

  // Not onClose: that waits for open calls, and a server that ends meanwhile with the machine has not crashed.
  app.addHook("preClose", async () => {
    parts.disk.close();
    return parts.control.close();
  });
  app.addHook("preClose", () => parts.ownCopies.close());
  notFound(app);
  errors(app, parts.disk.failed);
  return app;
}
