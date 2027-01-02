import { availableParallelism } from "node:os";
import type { FastifyInstance } from "fastify";
import { maySave } from "../../shared/access.ts";
import { mayBanThere, mayTie } from "../../shared/visible.ts";
import { askAgain } from "./auth/gate.ts";
import { forgetMessages } from "./bot/messages.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import { endDiscordLinks } from "./joinLinks.ts";
import { planOf, rulesChanged } from "./maintenance.ts";
import { hostMemory, NEW_SERVER } from "./newServer.ts";
import type { Parts } from "./parts.ts";
import { serverNow, type Limits } from "./servers.ts";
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
      properties: {
        general: { type: "object", additionalProperties: false, properties: { memory: NEW_SERVER.properties.memory, cpu: { type: ["integer", "null"], minimum: 1 } } },
        ...Object.fromEntries(
          Object.entries(SECTIONS).map(([name, { first, fixed }]) => [name, { ...fieldsOf(Object.fromEntries(Object.entries(first).filter(([key]) => !fixed?.(key)))), required: [] }]),
        ),
      },
    },
  },
};
const ADDRESS = "/api/servers/:server/settings";
/** Of general there are only these two yet. */
type WithLimits = Settings & { general: Limits };
type Asked = { Params: { server: string }; Body: SettingsChanges & { general?: Partial<Limits> } };

const limitsOf = (db: Db, server: string) => db.prepare<[string], Limits>("SELECT memory, cpu FROM servers WHERE id = ?").get(server)!;
const readAll = (db: Db, server: string): WithLimits => ({ general: limitsOf(db, server), ...readSettings(db, server) });
/** They lie with the server, since its container is made from them. With more memory nothing says any more that it ran out of it. Only inside sessions.change. Returns whether there were any. */
function saveLimits(db: Db, server: string, changes: Partial<Limits> = {}) {
  if (Object.keys(changes).length === 0) return false;
  if ((changes.memory ?? 0) > hostMemory() || (changes.cpu ?? 0) > availableParallelism()) throw new Refusal("invalid");
  db.prepare("UPDATE servers SET trouble = iif(trouble = 'outOfMemory' AND @memory > memory, NULL, trouble), memory = @memory, cpu = @cpu WHERE id = @server").run({ ...limitsOf(db, server), ...changes, server });
  return true;
}

/** The settings of one server. */
export function serverSettings(app: FastifyInstance, parts: Parts) {
  const { db, clock, sessions, log, live, bot, control, whitelist, kicks } = parts;

  app.get<Asked>(ADDRESS, { config: { access: { right: "manage" } } }, async ({ params }): Promise<WithLimits> => readAll(db, params.server));

  app.patch<Asked>(ADDRESS, { config: { access: { right: "manage" } }, ...CHANGES }, async (request): Promise<WithLimits> => {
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
      const limited = saveLimits(db, server, request.body.general);
      const saved = saveSettings(db, server, request.body, bot.seen());
      if (saved.length === 0 && !limited) return readAll(db, server);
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
      const shown = ({ joinNote, maxPlayers, restartNeeded, memory, trouble, links, maintenance }: typeof now) => JSON.stringify([joinNote, maxPlayers, restartNeeded, memory, trouble, links === null, maintenance]);
      if (shown(now) !== shown(was)) live.send({ type: "server", server: now });
      log.add(account, { kind: "settingsSaved", tabs: [...(limited ? ["general" as const] : []), ...new Set(saved.map((name) => SECTIONS[name].tab))] }, server);
      return readAll(db, server);
    });
  });
}
