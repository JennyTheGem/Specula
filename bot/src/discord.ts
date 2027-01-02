import { Client, DiscordjsErrorCodes, Events, GatewayCloseCodes, GatewayIntentBits, Routes, SimpleShardingStrategy, Status, type ClientOptions } from "discord.js";
import type { Wanted } from "../../shared/bot.ts";
import type { Backend } from "./backend.ts";
import { createChannels } from "./channels.ts";
import { keepCommand } from "./command.ts";
import { readBot, watchChannels } from "./guilds.ts";
import { complain, say, writeError } from "./log.ts";
import { createMessages } from "./messages.ts";
import { createNames } from "./names.ts";
import { answer } from "./whitelist.ts";

// In seconds.
const GATHER = 2;
const FIRST_WAIT = 5;
const LONGEST_WAIT = 300;
/** So long a login may take, and so long discord.js may try to get a lost connection back by itself. */
const PATIENCE = 120;
/** So often it asks whether everyone can add it: Discord sends no event for that, and allows 50 calls a second. */
const ASK = 60;

export type Discord = {
  /** What the backend wants now. Another tokenSetAt is another token. opened: it is the first since the connection to the backend opened, so what was left undone can work now. */
  want(wanted: Wanted, opened: boolean): void;
  /** Logs out for good. */
  close(): Promise<void>;
};
type Login = { client: Client; end(): Promise<void>; look?(): void; rename?(): void; lookAtCommand?(): void; lookAtMessages?(): void; later?(): void };

/** Everything but the ids it told of itself: they bring nothing to do. */
const needsOf = ({ channels, remove }: Wanted) => JSON.stringify([channels.map((one) => ({ ...one, id: null })), remove]);
/** Everything but who plays how much where and what players still have to hear, which comes often. */
const withoutNews = (wanted: Wanted) => JSON.stringify({ ...wanted, states: null, messages: null });
const commandsOf = ({ whitelist }: Wanted) => JSON.stringify(whitelist.map(({ guild }) => guild).sort());

function makeLogin(options: Partial<ClientOptions>): Login {
  let over = false;
  const client = new Client({
    ...options,
    // discord.js would ask a second time by itself, and after 15 seconds take no answer for a failure: a channel could be there twice. An answer that never comes can still leave one behind.
    // It would also keep a call that Discord's limit holds back, and send it after the logout. channels.ts, names.ts, command.ts and messages.ts wait themselves. Only an answer to a person is held back, at most a second: Discord has no such limit for it, discord.js does.
    rest: { retries: 0, timeout: PATIENCE * 1000, rejectOnRateLimit: ({ method, route }) => method.toUpperCase() !== "GET" && !route.startsWith("/webhooks"), ...options.rest },
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
    ws: {
      buildStrategy(manager) {
        const ask = manager.options.retrieveSessionInfo;
        // discord.js asks this before each connection. One that it destroys while it connects would log in again half a second later, so then it gets no answer.
        manager.options.retrieveSessionInfo = (shard) => (over ? new Promise(() => {}) : ask(shard));
        return new SimpleShardingStrategy(manager);
      },
    },
  });
  return {
    client,
    end() {
      over = true;
      return client.destroy();
    },
  };
}

/** The bot in Discord: one login at most, with the token that is wanted now. The backend hears how it is, which channels it made and what it told players. options are for a made up Discord, tests give a shorter second too. */
export function createDiscord({ tell, keep, link, told, isOpen }: Omit<Backend, "close">, options: Partial<ClientOptions> = {}, second = 1000): Discord {
  const channels = createChannels(keep, second);
  const names = createNames(second);
  const messages = createMessages({ told, isOpen }, second);
  let wanted: Wanted | undefined;
  let closed = false;
  /** The login that counts. Whatever an older one still says is ignored. */
  let login: Login | null = null;
  let wait = FIRST_WAIT;
  let hasFailed = false;
  let retry: NodeJS.Timeout | undefined;
  let gather: NodeJS.Timeout | undefined;
  let patience: NodeJS.Timeout | undefined;
  let asking: NodeJS.Timeout | undefined;
  /** Whether everyone can add the bot of this token, as Discord last said. */
  let isPublic: boolean | null = null;

  async function leave() {
    for (const timer of [retry, gather, patience, asking]) clearTimeout(timer);
    gather = patience = undefined;
    const old = login;
    login = null;
    await old?.end().catch((error: unknown) => writeError("The logout from Discord failed", error));
  }

  function logIn(token: string, tokenSetAt: number) {
    const mine = makeLogin(options);
    const { client } = mine;
    login = mine;
    /** Runs only while this login counts. */
    const on =
      <T extends unknown[]>(what: (...all: T) => void) =>
      (...all: T) => {
        if (login === mine) what(...all);
      };
    const starting = () => tell({ tokenSetAt, state: "starting" });

    const refuse = () => {
      void leave();
      tell({ tokenSetAt, state: "refused" });
      complain("Discord does not accept the token of the bot, it waits for another one.");
    };
    const fail = (error: unknown) => {
      void leave();
      starting();
      if (!hasFailed) writeError("The bot cannot get into Discord, it goes on trying", error);
      hasFailed = true;
      retry = setTimeout(() => logIn(token, tokenSetAt), wait * second);
      wait = Math.min(2 * wait, LONGEST_WAIT);
    };
    const isHere = () => client.isReady() && client.ws.shards.every(({ status }) => status === Status.Ready);
    const discord = { client, tokenSetAt, now: () => (login === mine && wanted?.tokenSetAt === tokenSetAt && isHere() ? wanted : null) };
    const look = () => channels.look(discord);
    const rename = () => names.look(discord);
    const lookAtMessages = () => messages.look({ ...discord, token });
    const read = (client: Client<true>) => readBot(client, tokenSetAt, strong, (guild, id) => wanted?.own.includes(id) || channels.isFresh(client.application.id, guild, id), isPublic);
    const serversOf = (guild: string) => wanted?.whitelist.find((one) => one.guild === guild)?.servers ?? [];
    const command = keepCommand(client as Client<true>, (guild) => (login === mine && isHere() ? serversOf(guild).length > 0 : null), second);
    const report = () => {
      if (client.isReady() && isHere()) tell(read(client));
      else starting();
      // Discord tells of a new channel before it answers the bot. Until then nobody knows whose it is, so it is left out.
      if (channels.isMaking()) later();
    };
    const later = on(() => {
      gather ??= setTimeout(() => {
        gather = undefined;
        report();
      }, GATHER * second);
    });
    const strong = watchChannels(client, later);
    const giveTime = () => {
      patience ??= setTimeout(() => fail(null), PATIENCE * second);
    };
    let couldAsk = true;
    const ask = async () => {
      try {
        // With its own header: after a 401 for client.application.fetch() discord.js would forget the token for every other call too.
        const { bot_public } = (await client.rest.get(Routes.currentApplication(), { auth: false, headers: { authorization: `Bot ${token}` } })) as { bot_public?: unknown };
        if (login !== mine) return;
        couldAsk = true;
        if (typeof bot_public === "boolean" && bot_public !== isPublic) {
          isPublic = bot_public;
          later();
        }
      } catch (error) {
        if (login !== mine) return;
        if (couldAsk) writeError("Discord did not say whether everyone can add the bot, it asks again", error);
        couldAsk = false;
      }
      asking = setTimeout(ask, ASK * second);
    };
    Object.assign(mine, { look, rename, lookAtCommand: command.look, lookAtMessages, later });
    const isBack = () => {
      clearTimeout(patience);
      patience = undefined;
    };

    client.on(Events.Error, on((error) => writeError("Something failed in Discord", error)));
    client.on(Events.ShardDisconnect, on(({ code }) => (code === GatewayCloseCodes.AuthenticationFailed ? refuse() : fail({ code }))));
    client.on(Events.ShardReconnecting, on(() => {
      // Before it is online its own waits are too short: every half a second.
      if (!client.isReady()) return fail(null);
      later();
      giveTime();
    }));
    client.once(Events.ClientReady, on((client) => {
      wait = FIRST_WAIT;
      hasFailed = false;
      isBack();
      say(`Online in Discord. Discord servers: ${client.guilds.cache.size}.`);
      report();
      look();
      rename();
      command.look();
      lookAtMessages();
      void ask();
    }));
    client.on(Events.InteractionCreate, on((asked) => void answer(asked, serversOf, link)));
    for (const back of [Events.ShardResume, Events.ShardReady] as const) client.on(back, on(() => {
      isBack();
      later();
    }));
    // It does not say which Discord servers removed the bot and invited it again meanwhile.
    client.on(Events.ShardReady, on(() => command.forget()));
    // Only what was left undone: what somebody deleted comes back at the next login or change, or the two would fight.
    for (const back of [Events.ShardResume, Events.ShardReady, Events.GuildAvailable] as const) client.on(back, on(() => {
      if (channels.unfinished()) look();
      rename();
      command.look();
      lookAtMessages();
    }));
    client.on(Events.GuildCreate, on(({ id }) => {
      command.forget(id);
      command.look();
    }));
    for (const change of [Events.GuildCreate, Events.GuildDelete, Events.GuildUpdate, Events.GuildAvailable, Events.GuildRoleCreate, Events.GuildRoleUpdate, Events.GuildRoleDelete, Events.GuildMemberAvailable, Events.GuildMemberUpdate, Events.UserUpdate] as const) client.on(change, later);

    starting();
    giveTime();
    client.login(token).catch(on((error: unknown) => ((error as { code?: unknown } | null)?.code === DiscordjsErrorCodes.TokenInvalid ? refuse() : fail(error))));
  }

  return {
    want(next, opened) {
      if (closed) return;
      const before = wanted;
      wanted = next;
      if (next.tokenSetAt === before?.tokenSetAt) {
        login?.rename?.();
        login?.lookAtMessages?.();
        if (!opened && withoutNews(next) === withoutNews(before)) return;
        if (channels.unfinished() || needsOf(next) !== needsOf(before)) login?.look?.();
        if (commandsOf(next) !== commandsOf(before)) login?.lookAtCommand?.();
        // Which channels are its own can be different.
        return login?.later?.();
      }
      wait = FIRST_WAIT;
      hasFailed = false;
      isPublic = null;
      void leave();
      if (next.token !== null && next.tokenSetAt !== null) return logIn(next.token, next.tokenSetAt);
      tell(null);
      say("The bot waits for its token: put it in on the Discord page of a server.");
    },
    async close() {
      closed = true;
      await leave();
      await Promise.all([channels.idle(), messages.idle()]);
    },
  };
}
