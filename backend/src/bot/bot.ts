import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { BOT_LIMITS, type BotGuild, type BotReport, type DiscordBot, type OwnReport, type Wanted } from "../../../shared/bot.ts";
import { plain } from "../../../shared/text.ts";
import type { Sessions } from "../auth/sessions.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { Refusal } from "../http/errors.ts";
import { BEATS, finish, isLost, LOOK } from "../live.ts";
import type { Clock } from "../parts.ts";
import type { SecretBox } from "../secretBox.ts";
import { createChannels } from "./channels.ts";
import { messagesNow } from "./messages.ts";
import { readGuilds } from "./state.ts";
import { whitelistNow } from "./whitelist.ts";

/** sent is the last line, timer looks for a new one, report what the bot said since it opened. */
type Stream = { out: Readable; response: ServerResponse; sent: string; timer?: NodeJS.Timeout; report?: Pick<BotReport, "state" | "tokenSetAt"> };
/** The bot as the pages may know it, before the Minecraft servers that belong to its Discord servers. */
export type SeenBot = Omit<DiscordBot, "guilds" | "hasAddress"> & { guilds: BotGuild[] };

export type Bot = {
  /** Stores the token and forgets the bot of the old one. Only inside sessions.change. Only the main owner sets it: a route for it has the access "owner", and none gives the token back. */
  setToken(token: string): void;
  /** Deletes the token and everything known about its bot. What the servers have set for Discord stays. Only inside sessions.change. */
  removeToken(): void;
  /** Something the bot has to do may be different now. Inside a change it goes out once that is written. */
  changed(): void;
  /** The one stream of the bot, with everything it has to do. A new one ends the older. */
  open(response: ServerResponse): Readable | string;
  /** What the bot says about itself. Refuses what is about an older token. */
  report(report: BotReport): void;
  /** What the bot says about one channel it made or deleted. Refuses what it was not asked for. Only inside sessions.change. */
  keepChannel(report: OwnReport): void;
  /** One of the messages went out or never can. Only inside sessions.change. */
  toldPlayer(id: number): void;
  /** Null without a token. Everything but the state is as last seen. The bot's own channels are not in it. */
  seen(): SeenBot | null;
  /** Hears whenever seen() or the Discord server of a Minecraft server may be different now. atOnce: a person did it, not the bot. */
  onChange(listener: (atOnce: boolean) => void): void;
  /** Ends it for good. */
  close(): void;
};

/** What the Discord bot has to do. It is built again for every look, so also what another process changed gets there. */
export function createBot({ db, config, sessions, secrets, clock }: { db: Db; config: Config; sessions: Sessions; secrets: SecretBox; clock: Clock }): Bot {
  const token = db.prepare<[], { sealed: Buffer; tokenSetAt: number }>("SELECT sealed, tokenSetAt FROM bot JOIN secrets ON purpose = token");
  const saved = db.prepare<[], { tokenSetAt: number; name: string | null; applicationId: string | null; guilds: string }>("SELECT tokenSetAt, name, applicationId, guilds FROM bot");
  const channels = createChannels(db);
  const save = db.prepare("UPDATE bot SET name = ?, applicationId = ?, guilds = ? WHERE tokenSetAt = ?");
  let stream: Stream | null = null;
  /** Whether everyone can add the bot of this token, as it last said. */
  let known: { tokenSetAt: number; isPublic: boolean } | null = null;
  let closed = false;
  /** When the newest token was stored, also one that is removed. */
  let latest = 0;
  const listeners: ((atOnce: boolean) => void)[] = [];
  const tell = (atOnce = false) => listeners.forEach((listener) => listener(atOnce));
  const stateOf = (tokenSetAt: number) => (!stream ? "offline" : stream.report?.tokenSetAt === tokenSetAt ? stream.report.state : "starting");

  const lineNow = () => {
    const row = token.get();
    const wanted: Wanted = { ...(row ? { token: secrets.open(row.sealed, "botToken"), tokenSetAt: row.tokenSetAt } : { token: null, tokenSetAt: null }), ...channels.wanted(saved.get()), whitelist: whitelistNow(db, config), messages: messagesNow(db, clock()) };
    return `${JSON.stringify(wanted)}\n`;
  };

  const forget = (which: Stream) => {
    clearInterval(which.timer);
    if (stream !== which) return;
    stream = null;
    tell();
  };
  const end = () => {
    if (!stream) return;
    const old = stream;
    forget(old);
    finish(old);
  };
  const send = () => {
    // Never more than one line waits for a bot that does not read: the next look brings what is true then.
    if (!stream || stream.out.readableLength > 0) return;
    const line = lineNow();
    if (line === stream.sent) return;
    stream.sent = line;
    stream.out.push(line);
  };
  const changed = () => {
    sessions.after(() => tell(true));
    sessions.after(send);
  };

  return {
    setToken(token) {
      db.prepare("INSERT INTO secrets (purpose, sealed) VALUES ('botToken', ?) ON CONFLICT DO UPDATE SET sealed = excluded.sealed").run(secrets.seal(token, "botToken"));
      // Never the same number twice, also within one ms or with a clock that was set back: a report about the old one would count for this one.
      latest = Math.max(clock(), latest + 1, (saved.get()?.tokenSetAt ?? 0) + 1);
      db.prepare("INSERT OR REPLACE INTO bot (id, tokenSetAt) VALUES (1, ?)").run(latest);
      changed();
    },
    removeToken() {
      // The row of the bot goes with it.
      db.prepare("DELETE FROM secrets WHERE purpose = 'botToken'").run();
      changed();
    },
    changed,
    open(response) {
      if (closed) return "";
      const sent = lineNow();
      end();
      const mine: Stream = { out: new Readable({ read() {} }), response, sent };
      stream = mine;
      tell();
      mine.out.once("close", () => forget(mine)).push(sent);
      let looks = 0;
      mine.timer = setInterval(() => {
        if (isLost(mine)) return forget(mine);
        if (++looks % BEATS === 0) {
          // A line still waits, so it does not read.
          if (mine.out.readableLength > 0) {
            forget(mine);
            return void response.destroy();
          }
          mine.out.push("\n");
        }
        try {
          send();
        } catch (error) {
          // Such as a disk that fails. The bot goes on with what it knows.
          process.emitWarning(error instanceof Error ? error : String(error));
        }
      }, LOOK).unref();
      return mine.out;
    },
    report(report) {
      const { state, tokenSetAt } = report;
      const row = saved.get();
      if (row?.tokenSetAt !== tokenSetAt) throw new Refusal("oldToken");
      if (report.state === "online") save.run(plain(report.name, BOT_LIMITS.userName), report.applicationId, JSON.stringify(readGuilds(report, () => JSON.parse(row.guilds))), tokenSetAt);
      if (report.state === "online" && typeof report.isPublic === "boolean") known = { tokenSetAt, isPublic: report.isPublic };
      const before = stateOf(tokenSetAt);
      if (stream) stream.report = { state, tokenSetAt };
      // The small ones can come quickly.
      if (state === "online" || stateOf(tokenSetAt) !== before) tell();
      // In a Discord server it was not in before there can be something to make.
      if (state === "online") send();
    },
    keepChannel({ tokenSetAt, ...report }) {
      const row = saved.get();
      if (row?.tokenSetAt !== tokenSetAt) throw new Refusal("oldToken");
      channels.keep(row, report);
      sessions.after(send);
    },
    toldPlayer(id) {
      db.prepare("DELETE FROM playerMessages WHERE id = ?").run(id);
      // The next ones, without waiting for a look.
      sessions.after(send);
    },
    seen() {
      const row = saved.get();
      if (!row) return null;
      const own = channels.own(row.applicationId);
      const guilds: BotGuild[] = JSON.parse(row.guilds);
      return { ...row, state: stateOf(row.tokenSetAt), isPublic: known?.tokenSetAt === row.tokenSetAt ? known.isPublic : null, guilds: guilds.map((guild) => ({ ...guild, channels: guild.channels.filter(({ id }) => !own.has(id)) })) };
    },
    onChange: (listener) => void listeners.push(listener),
    close() {
      closed = true;
      end();
    },
  };
}
