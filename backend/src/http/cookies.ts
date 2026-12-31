import { randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

const DAY = 86_400_000;

/** session: who is signed in. known: a browser that signed in before. setup: the setup code was accepted. ticket: the password was right and the code is still missing. */
export type CookieKind = "session" | "known" | "setup" | "ticket";
const NAMES: Record<CookieKind, string> = { session: "specula", known: "specula-known", setup: "specula-setup", ticket: "specula-ticket" };
/** The longest a cookie lasts, in ms. */
export const LASTS: Record<CookieKind, number> = { session: 30 * DAY, known: 90 * DAY, setup: DAY, ticket: 5 * 60_000 };

/** The value of every cookie: 32 random bytes. Only its hash is stored. */
export const newToken = () => randomBytes(32).toString("base64url");
const isToken = (value: string) => /^[\w-]{43}$/.test(value);

export type Cookies = {
  /** Its token. Null when it is missing, there twice or not in the form of a token. */
  read(request: Pick<FastifyRequest, "headers">, kind: CookieKind): string | null;
  /** lasts in ms, for a session what is left of its 30 days. */
  set(reply: FastifyReply, kind: CookieKind, token: string, lasts?: number): void;
  clear(reply: FastifyReply, kind: CookieKind): void;
};

/** The one place for names and attributes. https: whether people reach Specula over it, only then the cookies are Secure and named __Host-. */
export function createCookies(https: boolean): Cookies {
  const nameOf = (kind: CookieKind) => (https ? "__Host-" : "") + NAMES[kind];
  const write = (reply: FastifyReply, kind: CookieKind, value: string, seconds: number) => {
    // Fastify adds each one to those that are there.
    reply.header("set-cookie", `${nameOf(kind)}=${value}; Max-Age=${seconds}; Path=/; HttpOnly; SameSite=Strict${https ? "; Secure" : ""}`);
  };
  return {
    read({ headers }, kind) {
      const start = `${nameOf(kind)}=`;
      const found = (headers.cookie ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(start));
      const value = found[0]?.slice(start.length) ?? "";
      return found.length === 1 && isToken(value) ? value : null;
    },
    set(reply, kind, token, lasts = LASTS[kind]) {
      if (!isToken(token)) throw new Error("Not a token");
      write(reply, kind, token, Math.floor(Math.max(0, Math.min(lasts, LASTS[kind])) / 1000));
    },
    clear: (reply, kind) => write(reply, kind, "", 0),
  };
}
