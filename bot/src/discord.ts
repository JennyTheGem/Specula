import { Client, DiscordjsErrorCodes, Events, GatewayCloseCodes, GatewayIntentBits, SimpleShardingStrategy, Status, type ClientOptions } from "discord.js";
import type { BotReport, Wanted } from "../../shared/bot.ts";
import { readBot, watchChannels } from "./guilds.ts";
import { complain, say, writeError } from "./log.ts";

// In seconds.
const GATHER = 2;
const FIRST_WAIT = 5;
const LONGEST_WAIT = 300;
/** So long a login may take, and so long discord.js may try to get a lost connection back by itself. */
const PATIENCE = 120;

export type Discord = {
  /** What the backend wants now. Another tokenSetAt is another token. */
  want(wanted: Wanted): void;
  /** Logs out for good. */
  close(): Promise<void>;
};
type Login = { client: Client; end(): Promise<void> };

function makeLogin(options: Partial<ClientOptions>): Login {
  let over = false;
  const client = new Client({
    ...options,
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

/** The bot in Discord: one login at most, with the token that is wanted now. tell hears how it is. options are for a made up Discord, tests give a shorter second too. */
export function createDiscord(tell: (report: BotReport | null) => void, options: Partial<ClientOptions> = {}, second = 1000): Discord {
  let wanted: Wanted | undefined;
  /** The login that counts. Whatever an older one still says is ignored. */
  let login: Login | null = null;
  let wait = FIRST_WAIT;
  let hasFailed = false;
  let retry: NodeJS.Timeout | undefined;
  let gather: NodeJS.Timeout | undefined;
  let patience: NodeJS.Timeout | undefined;

  async function leave() {
    for (const timer of [retry, gather, patience]) clearTimeout(timer);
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
    const later = on(() => {
      gather ??= setTimeout(() => {
        gather = undefined;
        if (client.isReady() && client.ws.shards.every(({ status }) => status === Status.Ready)) tell(readBot(client, tokenSetAt, strong));
        else starting();
      }, GATHER * second);
    });
    const strong = watchChannels(client, later);
    const giveTime = () => {
      patience ??= setTimeout(() => fail(null), PATIENCE * second);
    };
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
      tell(readBot(client, tokenSetAt, strong));
    }));
    for (const back of [Events.ShardResume, Events.ShardReady] as const) client.on(back, on(() => {
      isBack();
      later();
    }));
    for (const change of [Events.GuildCreate, Events.GuildDelete, Events.GuildUpdate, Events.GuildAvailable, Events.GuildRoleCreate, Events.GuildRoleUpdate, Events.GuildRoleDelete, Events.GuildMemberAvailable, Events.GuildMemberUpdate, Events.UserUpdate] as const) client.on(change, later);

    starting();
    giveTime();
    client.login(token).catch(on((error: unknown) => ((error as { code?: unknown } | null)?.code === DiscordjsErrorCodes.TokenInvalid ? refuse() : fail(error))));
  }

  return {
    want(next) {
      if (next.tokenSetAt === wanted?.tokenSetAt) return;
      wanted = next;
      wait = FIRST_WAIT;
      hasFailed = false;
      void leave();
      if (next.token !== null && next.tokenSetAt !== null) return logIn(next.token, next.tokenSetAt);
      tell(null);
      say("The bot waits for its token: put it in on the Discord page of a server.");
    },
    close: leave,
  };
}
