import { randomUUID } from "node:crypto";
import type { Role, SignedIn } from "../../shared/contract.ts";
import type { ServerEvent } from "../../shared/server.ts";
import { buildApp } from "./app.ts";
import type { Limits, Outcome, Who } from "./auth/limits.ts";
import { codeAt, newSecret, stepAt } from "./auth/totp.ts";
import { makeRecoveryCodes } from "./auth/twoFactor.ts";
import type { Parts } from "./parts.ts";
import { testParts } from "./testParts.ts";

export const PASSWORD = "correct-horse-battery";

/** Lets every try in and keeps how it ended. */
export function openLimits() {
  const tries: { who: Who; outcome: Outcome }[] = [];
  let over = false;
  const limits: Limits = { begin: (who) => ({ waitFor: 0, done: (outcome) => (tries.push({ who, outcome }), { over }) }) };
  return { limits, tries, endNext: () => (over = true) };
}

export type Access = { owner?: boolean; coOwner?: boolean; admin?: boolean; roles?: Record<string, Role>; password?: string; ownPassword?: boolean };

/** An authenticator app: the code of now, or of so many steps away. */
export const appOf = ({ clock }: Parts, secret: Buffer) => (off = 0) => codeAt(secret, stepAt(clock()) + off);

/** Turns two-factor on past the routes. Returns the app and the recovery codes. */
export function withTwoFactor(parts: Parts, account: string) {
  const { db, secrets } = parts;
  const secret = newSecret();
  const purpose = `twoFactor ${account}`;
  db.prepare("INSERT INTO twoFactor (account, lastStep) VALUES (?, -1)").run(account);
  db.prepare("INSERT INTO secrets (purpose, sealed) VALUES (?, ?)").run(purpose, secrets.seal(secret.toString("base64"), purpose));
  return { code: appOf(parts, secret), recovery: makeRecoveryCodes(db, account) };
}

/** Writes accounts and servers into the database, past the routes. */
export function filler({ db, clock, passwords }: Parts) {
  return {
    async account(name: string, { owner = false, coOwner = false, admin = false, roles = {}, password = PASSWORD, ownPassword = true }: Access = {}) {
      const id = randomUUID();
      db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, ?, ?, ?, ?, ?)").run(id, name, await passwords.hash(password, "known"), Number(admin || coOwner), Number(ownPassword), clock());
      if (coOwner) db.prepare("UPDATE accounts SET coOwner = 1 WHERE id = ?").run(id);
      if (owner) db.prepare("INSERT INTO owner VALUES (1, ?)").run(id);
      for (const [server, role] of Object.entries(roles)) db.prepare("INSERT INTO roles VALUES (?, ?, ?)").run(id, server, role);
      return id;
    },
    server(id: string, removedAt: number | null = null) {
      db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES (?, ?, 'Fabric', '1.21.11', 4, 0, ?)").run(id, id, removedAt);
    },
  };
}

/** Puts a player on a list of survival. Without an id it is another one than any Mojang of the tests says. */
export const putOnList = (db: Parts["db"], list: "whitelist" | "bans", name: string, uuid = "1".repeat(36)) =>
  void db.prepare(`INSERT INTO ${list} (server, uuid, name${list === "bans" ? ", source" : ""}) VALUES ('survival', ?, ?${list === "bans" ? ", 'Rcon'" : ""})`).run(uuid, name);

/** A browser on the page of Specula, it keeps its cookies. me: the id of who signed in here, for a copy of its cookies it is given. */
export function browser(app: ReturnType<typeof buildApp>, cookies = new Map<string, string>(), me = "") {
  const cookie = () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  const send = async (method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object | string) => {
    const answer = await app.inject({
      method,
      url,
      headers: {
        host: "localhost:8080",
        origin: "http://localhost:8080",
        "x-specula": "1",
        cookie: cookie(),
        ...(payload !== undefined && { "content-type": "application/json" }),
      },
      payload,
    });
    for (const { name, value } of answer.cookies) {
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    if (method === "POST" && url.startsWith("/api/session")) me = (answer.json() as SignedIn | null)?.account?.id ?? me;
    return answer;
  };
  return {
    cookies,
    me: () => me,
    send,
    /** Status and body in one. */
    async call(...what: Parameters<typeof send>) {
      const { statusCode, body } = await send(...what);
      return [statusCode, body && JSON.parse(body)] as [number, never];
    },
    /** Opens the live data. text and heard are what came until now. */
    async listen(headers: Record<string, string> = {}) {
      const answer = await app.inject({ method: "GET", url: "/api/events", headers: { host: "localhost:8080", cookie: cookie(), ...headers }, payloadAsStream: true });
      let text = "";
      let over = false;
      const stream = answer.stream().setEncoding("utf8").on("data", (part) => (text += part));
      stream.once("close", () => (over = true));
      // What was sent already arrives now.
      await new Promise((resolve) => setImmediate(resolve));
      return {
        answer,
        text: () => text,
        heard: () => text.split("\n\n").filter((part) => part.startsWith("data: ")).map((part): ServerEvent => JSON.parse(part.slice(6))),
        over: () => over,
        stream,
      };
    },
    signIn: (name: string, password = PASSWORD) => send("POST", "/api/session", { name, password }),
  };
}

/** An app with a main owner, an admin, a moderator and a helper of survival. creative has nobody, old was removed. Whatever is given takes the place of a part. */
export async function filledApp(given: Parameters<typeof testParts>[0] = {}) {
  const { limits, tries, endNext } = openLimits();
  const parts = testParts({ limits, ...given });
  const fill = filler(parts);
  for (const id of ["survival", "creative"]) fill.server(id);
  fill.server("old", 1);
  const ids = {
    olivia: await fill.account("olivia", { owner: true }),
    adam: await fill.account("adam", { admin: true }),
    mira: await fill.account("mira", { roles: { survival: "moderator" } }),
    jonas: await fill.account("jonas", { roles: { survival: "helper" } }),
  };
  const app = buildApp(parts);
  return { app, parts, fill, ids, tries, endNext, open: () => browser(app) };
}
