import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Wanted } from "../../../shared/bot.ts";
import type { Sessions } from "../auth/sessions.ts";
import type { Db } from "../db.ts";
import { BEATS, finish, isLost, LOOK } from "../live.ts";
import type { Clock } from "../parts.ts";
import type { SecretBox } from "../secretBox.ts";

/** sent is the last line, timer looks for a new one. */
type Stream = { out: Readable; response: ServerResponse; sent: string; timer?: NodeJS.Timeout };

export type Bot = {
  /** Stores the token and forgets the bot of the old one. Only inside sessions.change. */
  setToken(token: string): void;
  /** Something the bot has to do may be different now. Inside a change it goes out once that is written. */
  changed(): void;
  /** The one stream of the bot, with everything it has to do. A new one ends the older. */
  open(response: ServerResponse): Readable | string;
  /** Ends it for good. */
  close(): void;
};

/** What the Discord bot has to do. It is built again for every look, so also what another process changed gets there. */
export function createBot({ db, sessions, secrets, clock }: { db: Db; sessions: Sessions; secrets: SecretBox; clock: Clock }): Bot {
  const token = db.prepare<[], { sealed: Buffer; tokenSetAt: number }>("SELECT sealed, tokenSetAt FROM bot JOIN secrets ON purpose = token");
  let stream: Stream | null = null;
  let closed = false;

  const lineNow = () => {
    const row = token.get();
    const wanted: Wanted = row ? { token: secrets.open(row.sealed, "botToken"), tokenSetAt: row.tokenSetAt } : { token: null, tokenSetAt: null };
    return `${JSON.stringify(wanted)}\n`;
  };

  const forget = (which: Stream) => {
    clearInterval(which.timer);
    if (stream === which) stream = null;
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
  const changed = () => sessions.after(send);

  return {
    setToken(token) {
      db.prepare("INSERT INTO secrets (purpose, sealed) VALUES ('botToken', ?) ON CONFLICT DO UPDATE SET sealed = excluded.sealed").run(secrets.seal(token, "botToken"));
      db.prepare("INSERT OR REPLACE INTO bot (id, tokenSetAt) VALUES (1, ?)").run(clock());
      changed();
    },
    changed,
    open(response) {
      if (closed) return "";
      const sent = lineNow();
      end();
      const mine: Stream = { out: new Readable({ read() {} }), response, sent };
      stream = mine;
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
    close() {
      closed = true;
      end();
    },
  };
}
