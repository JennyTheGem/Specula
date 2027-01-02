import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { can } from "../../shared/access.ts";
import type { Me } from "./auth/gate.ts";
import type { Sessions } from "./auth/sessions.ts";
import { readCalls } from "./calls.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import { OutsideError, type Outside } from "./outside.ts";
import type { Clock, Parts } from "./parts.ts";
import { faceIn } from "./skinFace.ts";
import { playingAs } from "./whoPlays.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A skin is asked for again after this long. */
export const WEEK = 7 * DAY;
/** One that nobody needed for so long goes. */
export const UNNEEDED = 90 * DAY;
/** How much an answer may have, in bytes. */
const MOST = 64 * 1024;
/** So many skins in one go, then a break of so many ms: a long list must not use up what Mojang allows. */
export const GO = { skins: 20, rest: 20_000 };

/** One that Mojang gave out. The ids of an offline server are version 3, and nobody there knows them. */
const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[\da-f]{4}-[\da-f]{12}$/;
/** Mojang still writes http. Only the id at the end is used. */
const TEXTURE = /^https?:\/\/textures\.minecraft\.net\/texture\/([\da-f]{1,64})$/;

export type Skins = {
  /** A player came online, was accepted or is needed otherwise: their skin is fetched in the background, and again every week. Works inside sessions.change too. */
  seen(uuid: string): void;
  /** They are off a list: without another one and without an account nobody needs them, unless they were seen on a server: they can play right now, or come back soon. The file goes with the next tidying. Works inside sessions.change too. */
  left(uuid: string): void;
  /** The face as a PNG, null without one and while skins are off. It never asks Mojang. */
  face(uuid: string): Buffer | null;
  /** Looks whether there is something to fetch. */
  wake(): void;
  /** Before it nothing is fetched. */
  begin(): void;
  close(): void;
};

/** The faces of players, cut out of their skins. All fetching happens here, one skin at a time, and never because someone asked for a face. */
export function createSkins({ db, config, clock, sessions, outside }: { db: Db; config: Config; clock: Clock; sessions: Sessions; outside: Outside }): Skins {
  const folder = join(config.dataDir, "faces");
  const fileOf = (uuid: string) => join(folder, `${uuid}.png`);
  const need = db.prepare("INSERT INTO skins (uuid, neededAt) VALUES (?, ?) ON CONFLICT DO UPDATE SET neededAt = excluded.neededAt");
  const needAgain = db.prepare("UPDATE skins SET neededAt = @now WHERE uuid = @uuid AND abs(neededAt - @now) > @day");
  // Further away than a week: the clock was set back.
  const due = db.prepare<[object], { rowid: number; uuid: string }>("SELECT rowid, uuid FROM skins WHERE nextAt <= @now OR nextAt > @now + @week ORDER BY nextAt LIMIT 1");
  const isThere = db.prepare("SELECT 1 FROM skins WHERE uuid = ?");
  const later = db.prepare("UPDATE skins SET nextAt = ? WHERE uuid = ?");
  const drop = db.prepare("DELETE FROM skins WHERE rowid = ?");
  const NOBODYS = "NOT EXISTS (SELECT 1 FROM accounts WHERE minecraftUuid = skins.uuid) AND NOT EXISTS (SELECT 1 FROM whitelist WHERE uuid = skins.uuid) AND NOT EXISTS (SELECT 1 FROM bans WHERE uuid = skins.uuid) AND NOT EXISTS (SELECT 1 FROM operators WHERE uuid = skins.uuid)";
  const forget = db.prepare(`DELETE FROM skins WHERE neededAt < ? AND ${NOBODYS}`);
  // Through the servers, so that the key of seenPlayers finds them.
  const leave = db.prepare(`DELETE FROM skins WHERE uuid = ? AND ${NOBODYS} AND NOT EXISTS (SELECT 1 FROM seenPlayers WHERE server IN (SELECT id FROM servers) AND uuid = skins.uuid)`);

  let state: "new" | "open" | "closed" = "new";
  let running = false;
  let inGo = 0;
  let looking: NodeJS.Timeout | undefined;
  let tidying: NodeJS.Timeout | undefined;
  let rest: NodeJS.Timeout | undefined;
  const mayFetch = () => state === "open" && !rest && readCalls(db).skins;
  const restFor = (time: number) => {
    rest = setTimeout(() => {
      rest = undefined;
      wake();
    }, time).unref();
  };

  /** The face Mojang has now, null for none and for anything that is no skin. undefined: fetching ended meanwhile. */
  async function ask(uuid: string) {
    const profile = await outside(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid.replaceAll("-", "")}`, "application/json", MOST);
    const texture = profile && textureIn(profile, uuid);
    if (!texture) return null;
    if (!mayFetch()) return undefined;
    const skin = await outside(`https://textures.minecraft.net/texture/${texture}`, "image/png", MOST);
    return skin && faceIn(skin);
  }

  function save(uuid: string, face: Buffer | null) {
    const file = fileOf(uuid);
    if (!face) return rmSync(file, { force: true });
    const fresh = `${file}.new`;
    try {
      writeFileSync(fresh, face, { mode: 0o600, flush: true });
      renameSync(fresh, file);
    } catch (error) {
      try {
        rmSync(fresh, { force: true });
      } catch {
        // tidy takes it.
      }
      throw error;
    }
  }

  async function fetchOne(uuid: string) {
    let wait = WEEK;
    let face: Buffer | null | undefined;
    try {
      face = await ask(uuid);
    } catch (error) {
      if (!(error instanceof OutsideError)) throw error;
      // It stays due, so it is the first one afterwards.
      if (error.problem === "tooMany") return void (state === "open" && restFor(MINUTE));
      // Mojang is away: the face from before stays. Too big is an answer, and no skin.
      if (error.problem !== "tooBig") wait = HOUR;
      face = null;
    }
    // Ended, switched off or forgotten while Mojang answered.
    if (face === undefined || !mayFetch() || !isThere.get(uuid)) return;
    if (wait === WEEK) save(uuid, face);
    later.run(clock() + wait, uuid);
  }

  async function work() {
    if (running) return;
    running = true;
    try {
      while (mayFetch()) {
        const next = due.get({ now: clock(), week: WEEK });
        if (!next) return;
        if (inGo >= GO.skins) {
          inGo = 0;
          return restFor(GO.rest);
        }
        inGo++;
        // It becomes an address and the name of a file.
        if (UUID.test(next.uuid)) await fetchOne(next.uuid);
        // Not by its uuid: a broken text is not found again.
        else drop.run(next.rowid);
      }
    } catch (error) {
      // Such as a full disk: asking Mojang for more would be for nothing.
      if (state === "closed") return;
      warn(error);
      restFor(HOUR);
    } finally {
      running = false;
    }
  }
  const wake = () => void work();

  /** What nobody needs any more goes, and every file without a row. */
  function tidy() {
    try {
      forget.run(clock() - UNNEEDED);
      const known = new Set(db.prepare<[], string>("SELECT uuid FROM skins").pluck().all());
      for (const name of readdirSync(folder)) {
        const [, uuid, fresh] = /^([\da-f-]{36})\.png(\.new)?$/.exec(name) ?? [];
        if (uuid && (fresh || !known.has(uuid))) rmSync(join(folder, name), { force: true });
      }
    } catch (error) {
      warn(error);
    }
  }

  return {
    seen(uuid) {
      if (!UUID.test(uuid)) return;
      try {
        need.run(uuid, clock());
      } catch (error) {
        // In a change it has to undo all of it.
        if (db.inTransaction) throw error;
        return warn(error);
      }
      sessions.after(wake);
    },
    left: (uuid) => void leave.run(uuid),
    face(uuid) {
      if (!UUID.test(uuid) || !readCalls(db).skins) return null;
      let face: Buffer;
      try {
        face = readFileSync(fileOf(uuid));
      } catch {
        return null;
      }
      try {
        needAgain.run({ uuid, now: clock(), day: DAY });
      } catch {
        // Such as a full disk. The face is there.
      }
      return face;
    },
    wake,
    begin() {
      if (state !== "new") return;
      state = "open";
      tidy();
      wake();
      looking = setInterval(wake, 10 * MINUTE).unref();
      tidying = setInterval(tidy, HOUR).unref();
    },
    close() {
      state = "closed";
      clearInterval(looking);
      clearInterval(tidying);
      clearTimeout(rest);
    },
  };
}

const warn = (error: unknown) => process.emitWarning(error instanceof Error ? error : String(error));

/** The id of the skin in Mojang's answer, null when there is none or it leads elsewhere. */
function textureIn(profile: Buffer, uuid: string): string | null {
  try {
    const { id, properties } = JSON.parse(String(profile));
    if (id !== uuid.replaceAll("-", "")) return null;
    const { value } = properties.find(({ name }: { name: unknown }) => name === "textures");
    // Buffer.from would fill as many bytes as {"length": 1e9} says.
    if (typeof value !== "string") return null;
    const { url } = JSON.parse(String(Buffer.from(value, "base64"))).textures.SKIN;
    return (typeof url === "string" && TEXTURE.exec(url)?.[1]) || null;
  } catch {
    return null;
  }
}

/** The player with this name, when whoever asks sees them somewhere. That is an admin's own player for the other overall admins, who is on a whitelist or banned for those with the right for players there, an operator for whoever manages that server, and who plays for everyone who sees that server. Later for strangers those that a public status page or map shows right now. */
function visiblePlayer(db: Db, me: Me | null, name: string) {
  // While someone else knows the password they are a stranger.
  if (!me?.account.ownPassword) return null;
  const own = can(me.account, undefined, "manage") && db.prepare<[string], string>("SELECT minecraftUuid FROM accounts WHERE minecraftName = ?").pluck().get(name);
  // The newest, as the page shows it.
  const listed = db.prepare<[object], { server: string; uuid: string }>("SELECT * FROM (SELECT server, uuid FROM whitelist WHERE name = @name ORDER BY rowid DESC) UNION ALL SELECT * FROM (SELECT server, uuid FROM bans WHERE name = @name ORDER BY created DESC, rowid DESC)").all({ name });
  const operators = db.prepare<[string], { server: string; uuid: string }>("SELECT server, uuid FROM operators WHERE name = ? ORDER BY uuid").all(name);
  const known = own || (listed.find(({ server }) => can(me.account, server, "players")) ?? operators.find(({ server }) => can(me.account, server, "manage")))?.uuid;
  const found = new Set(playingAs(db, name, (server) => can(me.account, server, "answer")));
  if (known) found.add(known);
  // The address has only the name. With two of them one would get the face of the other.
  return found.size === 1 ? [...found][0] : null;
}

/** So long a browser may keep a face, in seconds. Switched off or signed out, it is gone after that. */
const KEPT = 60;

/** Faces for the pages. Everything that is not there or not for them is the same 404. */
export function faces(app: FastifyInstance, { db, skins }: Parts) {
  app.get<{ Params: { name: string } }>("/api/faces/:name", { config: { access: "public" } }, async ({ me, params }, reply) => {
    const uuid = visiblePlayer(db, me, params.name);
    const face = uuid && skins.face(uuid);
    if (!face) throw new Refusal("unknown");
    return reply.headers({ "content-type": "image/png", "cache-control": `private, max-age=${KEPT}`, vary: "cookie" }).send(face);
  });
  app.addHook("preClose", async () => skins.close());
}
