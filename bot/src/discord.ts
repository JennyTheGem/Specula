import { Client, DiscordjsErrorCodes, Events, GatewayCloseCodes, GatewayIntentBits, SimpleShardingStrategy, Status, type ClientOptions } from "discord.js";
import type { Wanted } from "../../shared/bot.ts";
import type { Backend } from "./backend.ts";
import { createChannels } from "./channels.ts";
import { readBot, watchChannels } from "./guilds.ts";
import { complain, say, writeError } from "./log.ts";

// In seconds.
const GATHER = 2;
const FIRST_WAIT = 5;
const LONGEST_WAIT = 300;
/** So long a login may take, and so long discord.js may try to get a lost connection back by itself. */
const PATIENCE = 120;

export type Discord = {
  /** What the backend wants now, also at each new connection to it. Another tokenSetAt is another token. */
  want(wanted: Wanted): void;
  /** Logs out for good. */
  close(): Promise<void>;
};
type Login = { client: Client; end(): Promise<void>; look?(): void; later?(): void };

/** Everything but the ids it told of itself: they bring nothing to do. */
const needsOf = ({ channels, remove }: Wanted) => JSON.stringify([channels.map((one) => ({ ...one, id: null })), remove]);

function makeLogin(options: Partial<ClientOptions>): Login {
  let over = false;
  const client = new Client({
    ...options,
    // discord.js would ask a second time by itself, and after 15 seconds take no answer for a failure: a channel could be there twice. An answer that never comes can still leave one behind.
    // It would also keep a call that Discord's limit holds back, and send it after the logout. channels.ts waits itself.
    rest: { retries: 0, timeout: PATIENCE * 1000, rejectOnRateLimit: ({ method }) => method.toUpperCase() !== "GET", ...options.rest },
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

/** The bot in Discord: one login at most, with the token that is wanted now. The backend hears how it is and which channels it made. options are for a made up Discord, tests give a shorter second too. */
export function createDiscord({ tell, keep }: Pick<Backend, "tell" | "keep">, options: Partial<ClientOptions> = {}, second = 1000): Discord {
  const channels = createChannels(keep, second);
  let wanted: Wanted | undefined;
  let closed = false;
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
    const isHere = () => client.isReady() && client.ws.shards.every(({ status }) => status === Status.Ready);
    const look = () => channels.look({ client, tokenSetAt, now: () => (login === mine && wanted?.tokenSetAt === tokenSetAt && isHere() ? wanted : null) });
    const read = (client: Client<true>) => readBot(client, tokenSetAt, strong, (guild, id) => wanted?.own.includes(id) || channels.isFresh(client.application.id, guild, id));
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
    Object.assign(mine, { look, later });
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
    }));
    for (const back of [Events.ShardResume, Events.ShardReady] as const) client.on(back, on(() => {
      isBack();
      later();
    }));
    // Only what was left undone: what somebody deleted comes back at the next login or change, or the two would fight.
    for (const back of [Events.ShardResume, Events.ShardReady, Events.GuildAvailable] as const) client.on(back, on(() => channels.unfinished() && look()));
    for (const change of [Events.GuildCreate, Events.GuildDelete, Events.GuildUpdate, Events.GuildAvailable, Events.GuildRoleCreate, Events.GuildRoleUpdate, Events.GuildRoleDelete, Events.GuildMemberAvailable, Events.GuildMemberUpdate, Events.UserUpdate] as const) client.on(change, later);

    starting();
    giveTime();
    client.login(token).catch(on((error: unknown) => ((error as { code?: unknown } | null)?.code === DiscordjsErrorCodes.TokenInvalid ? refuse() : fail(error))));
  }

  return {
    want(next) {
      if (closed) return;
      const before = wanted;
      wanted = next;
      if (next.tokenSetAt === before?.tokenSetAt) {
        if (channels.unfinished() || needsOf(next) !== needsOf(before)) login?.look?.();
        // Which channels are its own can be different.
        return login?.later?.();
      }
      wait = FIRST_WAIT;
      hasFailed = false;
      void leave();
      if (next.token !== null && next.tokenSetAt !== null) return logIn(next.token, next.tokenSetAt);
      tell(null);
      say("The bot waits for its token: put it in on the Discord page of a server.");
    },
    async close() {
      closed = true;
      await leave();
      await channels.idle();
    },
  };
}
