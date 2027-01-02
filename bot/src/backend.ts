import { LINK_REFUSALS, type BotReport, type LinkRefusal, type LinkWish, type MadeLink, type OwnReport, type Wanted } from "../../shared/bot.ts";
import type { Kept } from "./channels.ts";
import type { Config } from "./config.ts";
import { complain, say, writeError } from "./log.ts";

// In seconds. The backend sends an empty line every 20.
const SILENCE = 45;
const LONGEST_WAIT = 30;
/** A stream that ended sooner counts as a failure: two bots with one secret keep ending each other's. */
const STEADY = 30;
/** So long someone in Discord waits for a link. */
const LINK_WAIT = 10;
/** Letters in one line. */
const LONGEST_LINE = 1024 * 1024;
/** These come with a waitFor. */
const WAITS: readonly LinkRefusal["error"][] = ["declined", "noNamesLeft"];

export type Backend = {
  /** What the bot says about itself from now on, null for nothing. Only the newest counts. */
  tell(report: BotReport | null): void;
  /** Says that the bot made or deleted a channel, until the backend answers or is away. */
  keep(report: OwnReport): Promise<Kept>;
  /** Says that a message to a player went out or never can, in the same way. */
  told(id: number): Promise<Kept>;
  /** Whether its stream is open, so that what it wants is still true. */
  isOpen(): boolean;
  /** Asks once for a join link. Null when the backend is away, slow or says something else. */
  link(wish: LinkWish): Promise<MadeLink | LinkRefusal | null>;
  close(): void;
};

const failed = (status: number) => Object.assign(new Error("The backend said no"), { status });

/** The signal of a fetch alone no longer ends its body once Node has collected the request. */
const endedBy = (signal: AbortSignal, body: ReadableStream<Uint8Array>) => body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal });

async function* linesOf(body: AsyncIterable<Uint8Array>, onBytes: () => void) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const bytes of body) {
    onBytes();
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = lines.pop()!;
    if (rest.length > LONGEST_LINE) throw new Error("A line without an end");
    yield* lines.filter(Boolean);
  }
}

function readWanted(line: string): Wanted {
  const { token, tokenSetAt, channels, remove, own, whitelist, states, messages } = JSON.parse(line);
  if (![channels, remove, own, whitelist, states, messages].every(Array.isArray)) throw new Error("Not what the backend sends");
  if (token === null ? tokenSetAt !== null : typeof token !== "string" || !Number.isSafeInteger(tokenSetAt)) throw new Error("Not what the backend sends");
  return { token, tokenSetAt, channels, remove, own, whitelist, states, messages };
}

/** What the backend said to a LinkWish. Nothing of it gets into an error. */
function readLink(status: number, said: unknown): MadeLink | LinkRefusal {
  const { address, server, until, error, waitFor } = (said ?? {}) as Record<string, unknown>;
  if (status === 200 && typeof address === "string" && /^https?:\/\/[^\s<>]+$/.test(address) && typeof server === "string" && Number.isSafeInteger(until)) return { address, server, until: until as number };
  const refusal = LINK_REFUSALS.find((one) => one === error);
  const waits = refusal && WAITS.includes(refusal);
  if (!refusal || (waits && !Number.isSafeInteger(waitFor))) throw failed(status);
  return waits ? { error: refusal, waitFor: waitFor as number } : { error: refusal };
}

/** Keeps the one stream to the backend open, for good. onWanted hears everything the bot has to do, at each opening and when it is different. opened: it is the first since the stream opened. */
export function connectBackend({ secret, url }: Config, onWanted: (wanted: Wanted, opened: boolean) => void): Backend {
  const headers = { authorization: `Bearer ${secret}` };
  const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  let closed = false;
  let stop = new AbortController();
  let isOpen = false;
  let openings = 0;
  let report: string | null = null;
  /** The one the backend has, or does not want. */
  let told: string | null = null;
  let telling = false;
  /** The log says it once, however many people ask meanwhile. */
  let linksFail = false;

  async function send(method: "PUT" | "POST", path: string, body: string, seconds = LONGEST_WAIT) {
    const signal = AbortSignal.timeout(seconds * 1000);
    const answer = await fetch(`${url}/${path}`, { method, headers: { ...headers, "content-type": "application/json" }, body, redirect: "error", signal });
    return { answer, read: (): Promise<unknown> => new Response(answer.body && endedBy(signal, answer.body)).json() };
  }

  async function put(path: string, body: string) {
    const { answer, read } = await send("PUT", path, body);
    const { status } = answer;
    if (status === 429) return { status, waitFor: Number(((await read()) as { waitFor?: number }).waitFor) };
    await answer.body?.cancel();
    return { status };
  }

  async function tellIt() {
    if (telling) return;
    telling = true;
    let wait = 1;
    while (isOpen && report !== null && report !== told) {
      const mine = report;
      const opening = openings;
      try {
        const { status, waitFor } = await put("state", mine);
        if (waitFor !== undefined) {
          await sleep(Math.min(waitFor / 1000 || wait, LONGEST_WAIT));
          continue;
        }
        const refused = [400, 413].includes(status);
        // A report about an older token: the stream brings the new one.
        if (status !== 204 && status !== 409 && !refused) throw failed(status);
        if (refused) writeError("The backend refused what the bot told about its Discord servers", failed(status));
        // A stream that opened meanwhile knows nothing of it.
        if (opening === openings) told = mine;
        wait = 1;
      } catch (error) {
        if (wait === 1) writeError("The backend did not take what the bot told, it tries again", error);
        await sleep(wait);
        wait = Math.min(2 * wait, LONGEST_WAIT);
      }
    }
    telling = false;
  }

  /** Until the backend answers or is away. */
  async function deliver(path: string, what: object, about: string): Promise<Kept> {
    let wait = 1;
    while (isOpen) {
      try {
        const { status } = await put(path, JSON.stringify(what));
        if (status === 204) return "kept";
        // Nobody wants it any more, or the token is another one.
        if (status === 400 || status === 409) return "refused";
        throw failed(status);
      } catch (error) {
        if (wait === 1) writeError(`The backend did not take what the bot told about ${about}, it tries again`, error);
        await sleep(wait);
        wait = Math.min(2 * wait, LONGEST_WAIT);
      }
    }
    return "lost";
  }

  async function listen() {
    let wait = 1;
    // What the log said last, so that it says each thing once.
    let said = "";
    const once = (what: string, write: () => void) => {
      if (said !== what) write();
      said = what;
    };
    while (!closed) {
      stop = new AbortController();
      const { signal } = stop;
      let opened = Infinity;
      const silence = setTimeout(() => stop.abort(), SILENCE * 1000);
      let problem: unknown;
      try {
        const answer = await fetch(`${url}/stream`, { headers, redirect: "error", signal });
        if (!answer.ok || !answer.body) throw failed(answer.status);
        for await (const line of linesOf(endedBy(signal, answer.body), () => silence.refresh())) {
          const wanted = readWanted(line);
          if (closed) return;
          const isFirst = !isOpen;
          if (isFirst) {
            isOpen = true;
            openings++;
            told = null;
            opened = performance.now();
            once("open", () => say("Connected to the backend."));
          }
          onWanted(wanted, isFirst);
          void tellIt();
        }
      } catch (error) {
        problem = error;
      } finally {
        clearTimeout(silence);
        stop.abort();
        isOpen = false;
      }
      if (closed) return;
      if (performance.now() - opened >= STEADY * 1000) wait = 1;
      if ((problem as { status?: number } | undefined)?.status === 401) {
        once("secret", () => complain("BOT_SECRET is another one than the backend has: the bot needs the same one."));
        wait = LONGEST_WAIT;
      } else once("gone", () => (problem ? writeError("The backend cannot be reached, the bot goes on trying", problem) : say("The backend ended the connection, the bot goes on trying.")));
      await sleep(wait);
      wait = Math.min(2 * wait, LONGEST_WAIT);
    }
  }
  void listen();

  return {
    tell(next) {
      report = next && JSON.stringify(next);
      void tellIt();
    },
    keep: (report) => deliver("channels", report, "a channel"),
    told: (id) => deliver("told", { id }, "a message"),
    isOpen: () => isOpen,
    async link(wish) {
      try {
        const { answer, read } = await send("POST", "link", JSON.stringify(wish), LINK_WAIT);
        const link = readLink(answer.status, await read());
        linksFail = false;
        return link;
      } catch (error) {
        if (!linksFail) writeError("The backend gave no link for /whitelist", error);
        linksFail = true;
        return null;
      }
    },
    close() {
      closed = true;
      stop.abort();
    },
  };
}
