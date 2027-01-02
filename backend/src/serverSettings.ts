import type { FastifyInstance } from "fastify";
import { maySave } from "../../shared/access.ts";
import { mayBanThere, mayTie } from "../../shared/visible.ts";
import { askAgain } from "./auth/gate.ts";
import { forgetMessages } from "./bot/messages.ts";
import { Refusal } from "./http/errors.ts";
import { endDiscordLinks } from "./joinLinks.ts";
import { planOf, rulesChanged } from "./maintenance.ts";
import type { Parts } from "./parts.ts";
import { serverNow } from "./servers.ts";
import { isObject, readSettings, saveSettings, SECTIONS, type Settings, type SettingsChanges } from "./settings.ts";

/** Exactly the fields of a value, so an unknown one is refused at any depth. What each can hold is asked in saveSettings. */
const fieldsOf = (value: unknown): object => {
  if (!isObject(value)) return {};
  return { type: "object", additionalProperties: false, required: Object.keys(value), properties: Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fieldsOf(one)])) };
};
const CHANGES = {
  // The longest texts in both languages fit, also with every letter escaped, and the biggest icon beside them.
  bodyLimit: 64 * 1024,
  schema: {
    body: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(SECTIONS).map(([name, { first, fixed }]) => [name, { ...fieldsOf(Object.fromEntries(Object.entries(first).filter(([key]) => !fixed?.(key)))), required: [] }]),
      ),
    },
  },
};
const ADDRESS = "/api/servers/:server/settings";
type Asked = { Params: { server: string }; Body: SettingsChanges };

/** The settings of one server. */
export function serverSettings(app: FastifyInstance, parts: Parts) {
  const { db, clock, sessions, log, live, bot, control, whitelist, kicks } = parts;

  app.get<Asked>(ADDRESS, { config: { access: { right: "manage" } } }, async ({ params }): Promise<Settings> => readSettings(db, params.server));

  app.patch<Asked>(ADDRESS, { config: { access: { right: "manage" } }, ...CHANGES }, async (request): Promise<Settings> => {
    const { server } = request.params;
    // Whoever plays already counts as there before.
    if (request.body.maintenance && planOf(db, server).since !== null) await kicks.see(server);
    return sessions.change(() => {
      const { account } = askAgain(parts, request);
      // Who may change only some of it.
      const { guild, ban } = request.body.discord ?? {};
      const before = readSettings(db, server).discord;
      const may = maySave(account, server, request.body) && (guild === undefined || mayTie(account, server, guild, before.guild)) && (ban === undefined || mayBanThere(account, server, ban, before.ban));
      if (!may) throw new Refusal("forbidden");
      const was = serverNow(parts, server);
      const saved = saveSettings(db, server, request.body, bot.seen());
      if (saved.length === 0) return readSettings(db, server);
      if (saved.includes("discord")) {
        bot.changed();
        const after = readSettings(db, server).discord;
        if (after.guild !== before.guild || !after.whitelist) {
          endDiscordLinks(db, server);
          forgetMessages(db, server);
        }
      }
      if (saved.includes("game") || saved.includes("rules")) sessions.after(() => control.setRules(server));
      // Who stands in the file of the game can be others now.
      if (saved.includes("maintenance")) {
        rulesChanged(db, server, clock());
        sessions.after(() => void whitelist.look(server));
      }
      live.send({ type: "settings", serverId: server });
      const now = serverNow(parts, server);
      const shown = ({ joinNote, maxPlayers, restartNeeded, links, maintenance }: typeof now) => JSON.stringify([joinNote, maxPlayers, restartNeeded, links === null, maintenance]);
      if (shown(now) !== shown(was)) live.send({ type: "server", server: now });
      log.add(account, { kind: "settingsSaved", tabs: [...new Set(saved.map((name) => SECTIONS[name].tab))] }, server);
      return readSettings(db, server);
    });
  });
}
