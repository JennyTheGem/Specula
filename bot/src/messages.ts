import { DiscordAPIError, MessageFlags, RateLimitError, RESTJSONErrorCodes as Code, Routes, time, TimestampStyles, type APIDMChannel, type Client, type RESTPostAPIChannelMessageJSONBody } from "discord.js";
import type { PlayerMessage, Wanted } from "../../shared/bot.ts";
import type { Backend } from "./backend.ts";
import { wordsOf, writeError } from "./log.ts";
import { asTyped, textOf } from "./texts.ts";

// In seconds.
/** Between two people: Discord is strict with bots that write to many. */
const GAP = 1;
const FIRST_WAIT = 5;
const LONGEST_WAIT = 300;
/** After Discord said that the bot opens too many, or refused the bot itself. */
const LONG_WAIT = 600;
const LONGEST_LIMIT = 3600;
/** So long Discord may take to answer: the others wait meanwhile. */
const PATIENCE = 15;

/** They block messages, left every Discord server the bot is in, or are gone. */
const NEVER: readonly unknown[] = [Code.CannotSendMessagesToThisUser, Code.CannotSendMessagesToThisUserDueToHavingNoMutualGuilds, Code.UnknownUser];
/** About the bot or Discord itself, so it counts for everyone. */
const NOBODY: readonly unknown[] = [
  Code.OpeningDirectMessagesTooFast, Code.SendMessagesHasBeenTemporarilyDisabled, Code.FeatureTemporarilyDisabledServerSide, Code.ServiceResourceIsBeingRateLimited, Code.APIResourceOverloaded,
  Code.Unauthorized, Code.VerifyYourAccount, Code.CloudflareIsBlockingYourRequest,
  // Taken for spam, and limited. Discord's docs do not have them.
  20026, 340002,
];

/** now is what is wanted at that moment, null once this login does not count any more or has no connection. */
type Look = { client: Client; token: string; now: () => Wanted | null };

function textFor({ server, player, accepted, language, askAgain, maintenance }: PlayerMessage) {
  const waits = askAgain !== null && askAgain > Date.now();
  const when = waits ? time(Math.ceil(askAgain / 1000), TimestampStyles.LongDateShortTime) : "";
  return textOf(accepted ? (maintenance ? "isInLater" : "isIn") : waits ? "isDeclined" : "isDeclinedForNow", language, { server: asTyped(server), player: asTyped(player), when });
}

/** Tells players what became of their request, one after the other. It outlives a login. */
export function createMessages({ told, isOpen }: Pick<Backend, "told" | "isOpen">, second = 1000) {
  /** What went out or never can, and whether the backend knows it. */
  const done = new Map<number, boolean>();
  /** When the next try is, by performance.now(), and how long the wait was, in seconds. */
  const waits = new Map<number, { until: number; wait: number }>();
  let allWaitUntil = 0;
  /** Whose waits these are: Discord counts for each application. */
  let application: string | undefined;
  /** The token Discord did not know: its wait is not for another one. */
  let refused: string | null = null;
  let next: Look | null = null;
  let running: Promise<void> | null = null;
  let again: NodeJS.Timeout | undefined;
  /** What the log said last, until one goes through. */
  let said = "";

  /** False when it is not wanted any more once the way to them is open. */
  async function send({ client, token, now }: Look, message: PlayerMessage) {
    // With its own header: after a 401 discord.js would forget the token for every other call too.
    const post = (route: `/${string}`, body: object) => client.rest.post(route, { body, auth: false, headers: { authorization: `Bot ${token}` }, signal: AbortSignal.timeout(PATIENCE * second) });
    const channel = (await post(Routes.userChannels(), { recipient_id: message.discordId })) as APIDMChannel;
    const still = isOpen() && now()?.messages.find(({ id }) => id === message.id);
    if (!still) return false;
    const body: RESTPostAPIChannelMessageJSONBody = {
      content: textFor(still),
      allowed_mentions: { parse: [] },
      flags: MessageFlags.SuppressEmbeds,
      // Should its answer get lost, Discord makes no second one within the next minutes.
      nonce: String(message.id),
      enforce_nonce: true,
    };
    await post(Routes.channelMessages(channel.id), body);
    return true;
  }

  /** True when it can never go out. */
  function failed(error: unknown, id: number, token: string) {
    const code = error instanceof DiscordAPIError ? error.code : null;
    if (NEVER.includes(code)) return true;
    const now = performance.now();
    if (error instanceof RateLimitError) {
      const wait = Math.min(Math.max(error.retryAfter || 0, second), LONGEST_LIMIT * second);
      waits.set(id, { until: now + wait, wait: 0 });
      if (error.global) allWaitUntil = now + wait;
      return false;
    }
    const words = wordsOf(error);
    if (said !== words) writeError("The bot could not tell a player what became of their request", error);
    said = words;
    const isRefused = error instanceof DiscordAPIError && error.status === 401;
    if (isRefused) refused = token;
    if (isRefused || NOBODY.includes(code)) allWaitUntil = now + LONG_WAIT * second;
    // The same once more would get the same answer. Code 0 is no answer of its own, such as from something in between.
    else if (error instanceof DiscordAPIError && error.status >= 400 && error.status < 500 && code) return true;
    const wait = Math.min(2 * (waits.get(id)?.wait ?? 0) || FIRST_WAIT, LONGEST_WAIT);
    waits.set(id, { until: now + wait * second, wait });
    return false;
  }

  /** False when the backend is away: it says what is wanted once it is back. */
  async function tell(id: number) {
    const isKnown = (await told(id)) !== "lost";
    if (isKnown) done.set(id, true);
    return isKnown;
  }

  async function run(look: Look) {
    clearTimeout(again);
    for (const [id, isKnown] of done) if (!isKnown && !(await tell(id))) return;
    for (;;) {
      const wanted = look.now();
      if (!wanted || !isOpen()) return;
      if (application !== look.client.application?.id || (refused !== null && refused !== look.token)) {
        application = look.client.application?.id;
        refused = null;
        allWaitUntil = 0;
        waits.clear();
      }
      const open = new Map(wanted.messages.map((one) => [one.id, one]));
      for (const [id, isKnown] of done) if (isKnown && !open.has(id)) done.delete(id);
      for (const id of waits.keys()) if (!open.has(id)) waits.delete(id);
      const waitsUntil = ({ id }: PlayerMessage) => waits.get(id)?.until ?? 0;
      // Who was not tried yet comes first, or a few whose calls hang would be ready again before the others had their turn.
      const [message] = [...open.values()].filter(({ id }) => !done.has(id)).sort((a, b) => waitsUntil(a) - waitsUntil(b));
      if (!message) return;
      const rest = Math.max(allWaitUntil, waitsUntil(message)) - performance.now();
      if (rest > 0) {
        again = setTimeout(() => start(look), rest).unref();
        return;
      }
      let isOver: boolean;
      try {
        isOver = await send(look, message);
        if (isOver) said = "";
      } catch (error) {
        isOver = failed(error, message.id, look.token);
      }
      if (isOver) {
        done.set(message.id, false);
        if (!(await tell(message.id))) return;
      }
      await new Promise((resolve) => setTimeout(resolve, GAP * second));
    }
  }

  async function work() {
    while (next) {
      const look = next;
      next = null;
      await run(look);
    }
    running = null;
  }

  function start(look: Look) {
    next = look;
    // What it calls can start it again at once.
    running ??= Promise.resolve().then(work);
  }

  return { look: start, idle: async () => void (await running) };
}
