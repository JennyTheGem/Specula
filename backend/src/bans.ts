import type { FastifyInstance } from "fastify";
import { setImmediate as breathe, setTimeout as sleep } from "node:timers/promises";
import { isBanTime } from "../../shared/banTime.ts";
import { playerCommand, safeText, typedText } from "../../shared/commandText.ts";
import { isPlayerName, isServerName, MAX_REASON, samePlayer } from "../../shared/playerName.ts";
import { plain } from "../../shared/text.ts";
import { askAgain } from "./auth/gate.ts";
import { object } from "./bot/state.ts";
import { createGameLists, isChanged, TRIES, within, type Line, type ListOptions } from "./gameLists.ts";
import { Refusal } from "./http/errors.ts";
import { closeRequests } from "./joinRequests.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";
import { bansHash, bansMark, gameReadsBans, keepBroken, readBans, writeBans, type Banned, type PlayerList } from "./playerLists.ts";
import { createPlayerFinder, pageRight } from "./playerPage.ts";
import { RconError, type Rcon } from "./rcon.ts";
import { MAX_ENTRIES, serverFiles } from "./serverFiles.ts";
import { BAN_ROWS, bansOf, NO_REASON, serverNow, shownPlayers, whitelistOf, type BanRow } from "./servers.ts";
import { shownPlaying } from "./whoPlays.ts";

/** One player who gets banned, or is free again with ban null. fresh: Mojang or the game said a moment ago that the name is theirs. by: the account whose lookups count. until is Specula's own end. done runs in the change that ends it, only when it worked. */
export type BanEdit = Player & { fresh?: boolean; by?: string; ban: { reason: string; until: number | null; discord: boolean } | null; done(): void };

/** So many whose time is up are let free in one look: someone at the page waits for the same turn. */
const LIFTS = 20;
/** So many new ones are written at once: a server can bring thousands, and everyone waits meanwhile. */
const PART = 1000;
/** Minecraft 1.12 counts them. */
const NONE = /^There are (?:no|0) /;
/** The game does not know the name, or Mojang did not answer it: right after its start the first lookup often fails. Nothing ran. The second is Minecraft 1.12, which looks up only for a ban. */
const NOBODY = /^(?:That player does not exist|Could not ban player )/;
/** What the game notes for a command of ours, and what the file has of one while it was off. */
const RCON = "Rcon";
const SPECULA = "Specula";
/** The game's own text stands for none. typed is what someone wrote, or what typedText made of it. */
const sameReason = (file: string | null, typed: string) => (file ?? NO_REASON) === (safeText(typed) || NO_REASON);
const SAME = ["name", "reason", "source", "created", "expires"] as const;

/** A ban that can be the one Specula asked for. Not with another reason, unless one that was asked for before can still come. */
const isMine = (entry: Banned, reason: string, first?: boolean) => entry.source === RCON && (!first || sameReason(entry.reason, reason));

type Seen = { state: PlayerList<Banned>["state"]; counts: boolean; mark: string; all: Map<string, Banned> };
type Try = { uuid: string; reason: string };
/** saved: the last known name first, so that the many a server lets free do not use up the lookups. only: created of the one ban that may be lifted. by: when it has to be over, by steady. Without it nobody waits: a name the game does not know has to wait for the next look, or a few of them hold up everyone else. late: a command for the same went out before, and can have run only now. first: none did before this change either. earlier: the reason of the one that did. end: this is another try with the same name, over by then. */
type How = { saved?: boolean; only?: number | null; by?: number; late?: boolean; first?: boolean; earlier?: string; end?: number };

export type Bans = ReturnType<typeof createBans>;

/**
 * The bans of all servers. The game's own file is right, SQLite follows it and knows when one ends: no end ever goes into the file. The game does not take such a ban off by itself, and the first try to join after the end fails in it.
 * While the server runs only commands count, it never reads the file again. They take a name, which the game looks up in its own list, up to a month old, and then at Mojang. So the file is asked by id afterwards, and whoever was hit instead gets back what they had.
 */
export function createBans(
  { config, db, clock, steady, sessions, live, log, skins, mojang, whitelist }: Pick<Parts, "config" | "db" | "clock" | "steady" | "sessions" | "live" | "log" | "skins" | "mojang" | "whitelist">,
  line: Line,
  options?: ListOptions,
) {
  const { times, say, once, stateOf, isThere, openLine, isBusy, inTurn, ask, isClosed, close, begin } = createGameLists({ db }, line, "Bans", options);
  const save = db.prepare(`INSERT INTO bans (server, uuid, name, reason, source, created, expires, until, discord) VALUES (@server, @uuid, @name, @reason, @source, @created, @expires, @until, @discord)
    ON CONFLICT DO UPDATE SET name = excluded.name, reason = excluded.reason, source = excluded.source, created = excluded.created, expires = excluded.expires, until = excluded.until, discord = excluded.discord`);
  const drop = db.prepare("DELETE FROM bans WHERE server = ? AND uuid = ?");
  const startTry = db.prepare("INSERT OR REPLACE INTO banTries (server, uuid, reason) VALUES (?, ?, ?)");
  const endTry = db.prepare("DELETE FROM banTries WHERE server = ? AND uuid = ?");
  const triesOf = db.prepare<[string], Try>("SELECT uuid, reason FROM banTries WHERE server = ?");
  const askedFor = db.prepare<[string], string>("SELECT uuid FROM joinRequests JOIN bans USING (server, uuid) WHERE server = ?").pluck();
  const peopleOf = db.prepare<[string], string>("SELECT discordId FROM discordNames JOIN bans USING (server, uuid) WHERE server = ?").pluck();
  const isDue = db.prepare<[object], number>("SELECT 1 FROM banTries WHERE server = @server UNION ALL SELECT 1 FROM bans WHERE server = @server AND (until <= @now OR expires IS NOT NULL) LIMIT 1");
  const filesOf = (id: string) => serverFiles(config.dataDir, id);
  const rowOf = db.prepare<[string, string], BanRow>(`${BAN_ROWS} AND uuid = ?`);
  const over = db.prepare<[string, number], BanRow>(`${BAN_ROWS} AND until <= ?`);
  /** Inside a change: neither who is banned nor the person behind them asks or hears any more. */
  const closeBanned = (id: string) => closeRequests(db, id, askedFor.all(id), clock(), peopleOf.all(id));
  const tell = (id: string) => live.send({ type: "server", server: serverNow({ db, config, clock }, id) });

  /** The files that said nothing at the last look. */
  const broken = new Map<string, { mark: string; until: number }>();
  /** What was in the file when SQLite last had the same. */
  const known = new Map<string, string>();
  /** Whom the game did not let free, by server and id, until the next try. */
  const stuck = new Map<string, number>();
  /** The read whose turn is still to come. */
  const coming = new Map<string, Promise<void>>();

  const put = (id: string, row: BanRow) => void save.run({ server: id, ...row });
  function free(id: string, uuid: string) {
    drop.run(id, uuid);
    skins.left(uuid);
  }

  /** A ban in the file that is none: it broke off or was refused. An operator can have made the same by hand, and that one is theirs. */
  const isStray = (one: Try | undefined, row: BanRow | undefined, entry: Banned) => one !== undefined && [RCON, SPECULA].includes(entry.source) && sameReason(entry.reason, one.reason) && row?.created !== entry.created;
  /** An entry with another created is another ban, so its end is not ours. Only in the turn of this server. */
  async function adopt(id: string, all: Map<string, Banned>) {
    if (all.size > PART) await breathe();
    const now = clock();
    const tries = new Map(triesOf.all(id).map((one) => [one.uuid, one]));
    const before = new Map(bansOf(db, id).map((row) => [row.uuid, row]));
    const gone = new Set(before.keys());
    const next: BanRow[] = [];
    for (const entry of all.values()) {
      const { uuid, created, expires } = entry;
      // A plugin wrote an end. The game counts it as over too.
      if (expires !== null && expires <= now) continue;
      gone.delete(uuid);
      const row = before.get(uuid);
      if (isStray(tries.get(uuid), row, entry) || (row && SAME.every((key) => row[key] === entry[key]))) continue;
      next.push({ ...entry, ...(row?.created === created && row.expires === null ? { until: row.until, discord: row.discord } : { until: null, discord: null }) });
    }
    // It broke off between pardon and ban.
    for (const uuid of tries.keys()) gone.delete(uuid);
    for (let from = 0, last = false; !last; from += PART) {
      if (from) await breathe();
      last = from + PART >= next.length;
      sessions.change(() => {
        if (!isThere(id)) return;
        for (const row of next.slice(from, from + PART)) {
          put(id, row);
          if (!before.has(row.uuid)) skins.seen(row.uuid);
        }
        if (!last) return;
        for (const uuid of gone) free(id, uuid);
        if (closeBanned(id) || next.length + gone.size > 0) tell(id);
      });
    }
  }

  /** Takes over what changed in the file. counts is false when that says nothing: it is missing or broken, or empty and the game does not say so too. It reads the file every time: a mod can change it and set the old time again. */
  async function follow(id: string): Promise<Seen> {
    const file = await readBans(filesOf(id));
    const all = new Map(file.state === "read" ? file.entries.map((entry) => [entry.uuid, entry]) : []);
    let counts = file.state === "read";
    if (counts && !all.size && bansOf(db, id, 1).length) {
      const open = openLine(id);
      counts = open !== null && NONE.test((await ask(open, "banlist players")) ?? "");
    }
    if (counts) broken.delete(id);
    else broken.set(id, { mark: file.mark, until: steady() + times.broken });
    if (counts) await adopt(id, all);
    return { state: file.state, counts, mark: file.mark, all };
  }
  /** By id, null while nobody can read the file. */
  async function entriesOf(id: string): Promise<Map<string, Banned> | null> {
    const file = await readBans(filesOf(id));
    return file.state === "broken" ? null : new Map(file.state === "read" ? file.entries.map((entry) => [entry.uuid, entry]) : []);
  }

  const remember = (id: string, uuid: string, reason: string) => sessions.change(() => void (isThere(id) && startTry.run(id, uuid, reason)));
  /** The ban of this change never went out, so only the one before it can still come. */
  const onlyEarlier = (id: string, uuid: string, reason?: string) => reason !== undefined && remember(id, uuid, reason);
  /** Bans this name with a reason, or lifts its ban with null. True once the file says so for the id, null when the ban in there is someone else's, "nobody" when nothing ran since the game does not know the name, "ran" when the game answered but the file does not say so yet. */
  async function send(id: string, open: Rcon, uuid: string, name: string, reason: string | null, { only, by = Infinity, late, first, end }: How): Promise<boolean | null | "nobody" | "ran"> {
    const command = (why: string | null) => (why === null ? playerCommand("pardon", name, "server") : playerCommand("ban", name, "server", why));
    const most = () => Math.max(times.often, Math.min(times.most, by - steady()));
    // Someone was faster, also in the console of Specula, which is Rcon too.
    const theirs = () => {
      if (first && !late) sessions.change(() => endTry.run(id, uuid));
      return null;
    };
    const there = await entriesOf(id);
    if (reason !== null && there?.has(uuid)) return late ? isMine(there.get(uuid)!, reason, first) || null : theirs();
    if (only !== undefined) {
      if (!there) return false;
      if (!there.has(uuid)) return true;
      if (there.get(uuid)!.created !== only) return theirs();
    }
    const before = there ?? new Map<string, Banned>(bansOf(db, id).map((row) => [row.uuid, row]));
    if (end !== undefined && end - steady() <= 2 * times.often) return "nobody";
    const until = end ?? steady() + most();
    const left = until - steady();
    let sent = true;
    const work = open.send(command(reason), left).catch((error: unknown) => {
      sent = !(error instanceof RconError) || error.mayHaveRun;
      throw error;
    });
    const answer = await within(left, work);
    // It waited behind another command until its time was up.
    if (!sent) return "nobody";
    if (answer !== null && NOBODY.test(answer)) {
      if (by === Infinity) return "nobody";
      await sleep(times.often, undefined, { ref: false });
      return send(id, open, uuid, name, reason, { only, by, late, first, end: until });
    }
    const nothing = answer !== null && /^Nothing changed/.test(answer);
    // A plugin that bans in place of the game notes another source.
    const isOurs = (one: Banned) => (nothing ? isMine(one, reason!, first) && !(first && !late) : isMine(one, reason!, first) || (answer !== null && (one.source === RCON || sameReason(one.reason, reason!))));
    // The game writes the file before it answers.
    for (let look = 0; look < 3; look++) {
      if (look) await sleep(times.often, undefined, { ref: false });
      const now = await entriesOf(id);
      if (!now) continue;
      const entry = now.get(uuid);
      if (reason === null ? !entry : entry) return !entry || isOurs(entry) || (nothing ? theirs() : null);
      // Did it not work to put that right, the next look does it.
      if (reason !== null) {
        const wrong = [...now.values()].find((one) => !before.has(one.uuid) && samePlayer(one.name, name) && sameReason(one.reason, reason) && isOurs(one));
        if (!wrong) continue;
        remember(id, wrong.uuid, reason);
        await ask(open, command(null), most());
        if ((await entriesOf(id))?.has(wrong.uuid) === false) sessions.change(() => endTry.run(id, wrong.uuid));
        return false;
      } else if (/^Unbanned /.test(answer ?? "")) {
        const other = [...before.values()].find((one) => !now.has(one.uuid));
        if (!other) continue;
        const why = typedText(other.reason ?? "");
        remember(id, other.uuid, why);
        if ((await send(id, open, other.uuid, name, why, { by, first: true })) === true) await again(id, other.uuid);
        return false;
      }
    }
    return answer === null || nothing ? false : "ran";
  }
  /** The ban that was there before is in the file anew: what Specula knows of it stays. */
  async function again(id: string, uuid: string) {
    const entry = (await entriesOf(id))?.get(uuid);
    if (!entry) return;
    sessions.change(() => {
      const row = rowOf.get(id, uuid);
      if (row) put(id, { ...row, ...entry });
      endTry.run(id, uuid);
    });
  }
  /** The same with the name they have today, or else the last one that is known. */
  async function byName(id: string, open: Rcon, { uuid, name, fresh, by: account }: Omit<BanEdit, "ban" | "done">, reason: string | null, how: How = {}): Promise<boolean> {
    const { saved, by = Infinity } = how;
    const hasTime = () => by - steady() > 2 * times.often;
    const names = [() => within(Math.min(times.most, by - steady()), mojang.nameOf(uuid, account)), async () => name];
    const tried = new Set<string>();
    let late = false;
    let ran = false;
    for (const next of fresh ? names.slice(1) : saved ? names.reverse() : names) {
      const called = hasTime() ? await next() : null;
      if (called === null || !isServerName(called) || tried.has(called.toLowerCase()) || !hasTime()) continue;
      tried.add(called.toLowerCase());
      const done = await send(id, open, uuid, called, reason, { ...how, late });
      if (done === "nobody") continue;
      if (done === null && reason !== null && !late) onlyEarlier(id, uuid, how.earlier);
      if (done === true || done === null) return done === true;
      late = true;
      if (done === "ran") ran = true;
    }
    if (!late) {
      // Nothing is still to come, so a ban from now on is someone else's. One that was lifted for this one comes back by its try.
      if (how.first && (reason === null || !rowOf.get(id, uuid))) sessions.change(() => endTry.run(id, uuid));
      if (reason !== null) onlyEarlier(id, uuid, how.earlier);
      return false;
    }
    // Another game can write it later than it answers.
    const end = Math.min(by, steady() + times.most - 2 * times.often);
    while (steady() < end) {
      await sleep(times.often, undefined, { ref: false });
      const now = await entriesOf(id);
      const entry = now?.get(uuid);
      if (now && (reason === null ? !entry : entry)) return !entry || isMine(entry, reason!, how.first && !ran);
    }
    return false;
  }

  /** Only while the server is off. Over the file that was seen only, else it throws "changed". Over a broken one only with a copy beside it, and not when only that one knows who is banned. */
  async function write(id: string, list: Banned[], { state, mark }: Seen) {
    const files = filesOf(id);
    if (state === "broken" && !(await keepBroken(files, bansOf(db, id, 1).length > 0))) {
      say(`Bans of ${id}: the list is broken, and Specula knows no ban of it or cannot copy it. It stays as it is, and the server does not start with it.`);
      throw new Refusal("notTaken");
    }
    await writeBans(files, list, mark);
  }
  /** Inside a change. */
  function letFree(id: string, row: BanRow) {
    free(id, row.uuid);
    log.add("server", { kind: "banEnded", player: isServerName(row.name) ? row.name : row.uuid }, id, row.uuid);
  }

  /** Ends what is over and takes back what broke off, in the file. starts: right before a start, when a file that says nothing is written again too, but not one that only the game reads. False when it still says nothing. */
  async function tidyFile(id: string, starts = false): Promise<boolean> {
    for (let tries = 1; ; tries++) {
      const seen = await follow(id);
      const now = clock();
      const ended = over.all(id, now);
      const rows = bansOf(db, id).filter(({ until }) => until === null || until > now);
      const mends = !seen.counts && (rows.length > 0 || ended.length > 0 || seen.state === "broken");
      if (seen.counts ? !ended.length && !triesOf.all(id).length : !starts || !mends) return seen.counts;
      if (seen.state === "broken" && (await gameReadsBans(filesOf(id)))) {
        say(`Bans of ${id}: the list is too long or has a date that Specula does not read. It stays as it is, and the game uses it.`);
        return false;
      }
      try {
        await write(id, rows, seen);
      } catch (error) {
        // Too long with what the game writes. Whoever is free comes off it once the server runs.
        if (seen.counts && error instanceof RangeError) return once(id, error), true;
        if (!isChanged(error) || tries === TRIES) throw error;
        continue;
      }
      if (mends) say(`Bans of ${id}: the list was ${seen.state === "read" ? "empty" : seen.state}. Specula wrote it again, with ${rows.length} bans.`);
      sessions.change(() => {
        if (!isThere(id)) return;
        for (const { uuid } of triesOf.all(id)) endTry.run(id, uuid);
        for (const row of ended) letFree(id, row);
        if (ended.length) tell(id);
      });
      return true;
    }
  }
  /** The same while it runs. */
  async function tidyGame(id: string, open: Rcon) {
    const tries = triesOf.all(id);
    // Once it answers again, nothing that was sent before is still to come.
    if (tries.length && (await ask(open, "list")) !== null) {
      for (const { uuid, reason } of tries) {
        const entry = (await entriesOf(id))?.get(uuid);
        const row = rowOf.get(id, uuid);
        if (entry && isStray({ uuid, reason }, row, entry) && !(await byName(id, open, entry, null, { only: entry.created }))) continue;
        if (row && !(await entriesOf(id))?.has(uuid)) {
          // It can run without an answer, and then this says whose it is.
          const why = typedText(row.reason ?? "");
          remember(id, uuid, why);
          if (!(await byName(id, open, row, why, { first: true }))) continue;
          await again(id, uuid);
        }
        sessions.change(() => endTry.run(id, uuid));
      }
    }
    for (const row of over.all(id, clock()).filter(({ uuid }) => steady() >= (stuck.get(`${id}/${uuid}`) ?? 0)).slice(0, LIFTS)) {
      const key = `${id}/${row.uuid}`;
      if (!(await byName(id, open, row, null, { saved: true, only: row.created }))) {
        stuck.set(key, steady() + times.broken);
        continue;
      }
      stuck.delete(key);
      sessions.change(() => {
        if (!isThere(id)) return;
        letFree(id, row);
        tell(id);
      });
    }
  }

  const isOff = (id: string) => ["offline", "crashed"].includes(stateOf(id) ?? "");
  /** Compares one server now. Never fails. calm: not one that said nothing a moment ago and is still the same. */
  const look = (id: string, calm = false) =>
    inTurn(id, async () => {
      if (isClosed() || !isThere(id)) return;
      const last = calm ? broken.get(id) : undefined;
      if (last && steady() < last.until && (await bansMark(filesOf(id))) === last.mark) return;
      const hash = await bansHash(filesOf(id));
      const due = isDue.get({ server: id, now: clock() }) !== undefined;
      if (calm && hash !== null && hash === known.get(id) && !due) return;
      known.delete(id);
      let counts: boolean;
      if (isOff(id)) counts = await tidyFile(id);
      else {
        ({ counts } = await follow(id));
        const open = openLine(id);
        if (counts && open) await tidyGame(id, open);
      }
      // Not when it was changed since, by Specula neither.
      if (counts && !due && hash !== null && hash === (await bansHash(filesOf(id)))) known.set(id, hash);
    }).catch((error: unknown) => once(id, error));

  /** The change itself while the server runs. there: there is a ban already. only: created of that one, where the file said it: one made since stays. Gives the entry the game made. */
  async function inGame(id: string, open: Rcon, edit: BanEdit, there: boolean, only: number | null | undefined, earlier: string | undefined, by: number): Promise<Banned | null> {
    const { uuid, ban } = edit;
    const first = earlier === undefined;
    // The game refuses to ban someone again.
    if ((!ban || there) && !(await byName(id, open, edit, null, { by, first, only }))) {
      // No ban of Specula went out yet, so another one in there is someone else's.
      const now = first && only !== undefined ? (await entriesOf(id))?.get(uuid) : undefined;
      if (now && now.created !== only) sessions.change(() => endTry.run(id, uuid));
      onlyEarlier(id, uuid, earlier);
      throw new Refusal("notTaken");
    }
    if (!ban) return null;
    const entry = (await byName(id, open, edit, ban.reason, { by, first, earlier })) ? (await entriesOf(id))?.get(uuid) : undefined;
    if (!entry) throw new Refusal("notTaken");
    return entry;
  }

  /** It is in the game: the rest in one change, for a ban that stays with the whitelist. That one goes on by itself when it takes longer than by. */
  async function finish(id: string, { uuid, ban, done }: BanEdit, entry: Banned | null, row: BanRow | undefined, by: number) {
    let ended = false;
    const end = () => {
      if (!isThere(id)) return false;
      if (ended) return true;
      ended = true;
      // With only another end nothing was sent, and an older command can still come. The next look ends that try.
      if (entry !== row) endTry.run(id, uuid);
      if (ban && entry) {
        put(id, { ...entry, until: ban.until, discord: ban.discord && row?.discord !== "done" ? "failed" : (row?.discord ?? null) });
        closeBanned(id);
        if (!row) skins.seen(uuid);
      } else free(id, uuid);
      done();
      return true;
    };
    const alone = () => sessions.change(() => void (end() && tell(id)));
    if (!ban || ban.until !== null) return alone();
    const left = whitelist
      .change(id, () => {
        if (whitelistOf(db, id).some((one) => one.uuid === uuid)) return { uuid, name: null, done: end };
        if (end()) tell(id);
        return null;
      })
      .then(() => true)
      .catch((error: unknown) => (say(`Bans of ${id}: someone who is banned stays on the whitelist, ${String(error)}`), false));
    // The ban counts all the same.
    if (!(await within(Math.max(times.often, by - steady()), left))) alone();
  }

  return {
    look,
    /** Whether a ban is being made or lifted there, or the list looked at. */
    isBusy,
    /** Takes over what the file says now, and never fails: for whoever is about to come onto the whitelist. Never in a turn of the whitelist: a ban waits for that one in its own. All who wait share one, or many calls keep a ban from its turn. */
    read(id: string): Promise<void> {
      const mine: Promise<void> =
        coming.get(id) ??
        inTurn(id, async () => {
          if (coming.get(id) === mine) coming.delete(id);
          known.delete(id);
          await follow(id);
        }).catch((error: unknown) => once(id, error));
      coming.set(id, mine);
      return mine;
    },
    /** Throws when the file has a ban of one of these now. It waits for no turn and changes nothing, so a change of the whitelist can ask. A file that says nothing refuses nobody: SQLite counts then. Neither does a ban of Specula on its way, as in adopt. */
    async refuse(id: string, uuids: string[]) {
      const all = await entriesOf(id).catch((error: unknown) => (once(id, error), null));
      const tries = triesOf.all(id);
      const isBanned = (uuid: string) => {
        const entry = all?.get(uuid);
        return entry !== undefined && (entry.expires === null || entry.expires > clock()) && !isStray(tries.find((one) => one.uuid === uuid), rowOf.get(id, uuid), entry);
      };
      if (uuids.some(isBanned)) throw new Refusal("banned");
    },
    /** Compares all servers, now and every 10 seconds. */
    begin: () => begin((id) => look(id, true)),
    close,

    /** Right before the server starts: a broken list would keep it from starting, and one that is missing or empty would let everyone in. So this one throws. */
    beforeStart: (id: string) => inTurn(id, async () => void (await tidyFile(id, true))),

    /**
     * Bans a player or lifts a ban. Comes back once the game has it, or at once when the server is off. One that starts is waited for.
     * begin runs inside sessions.change, after every wait, and can run more than once: it asks for the right, throws to refuse, and gives null when there is nothing to do.
     * Did it not work, it throws, and what is left of it in the game is taken back. came: when the request did, by steady.
     */
    async change(id: string, begin: () => BanEdit | null, came = steady()): Promise<void> {
      while (stateOf(id) === "starting" && steady() - came < times.waits) await sleep(times.often, undefined, { ref: false });
      const by = came + times.waits + 2 * times.most;
      // Who asks from now on reads after this one.
      coming.delete(id);
      return inTurn(id, async () => {
        known.delete(id);
        for (let tries = 1; ; tries++) {
          if (steady() - came > times.waits) throw new Refusal("busy");
          const seen = await follow(id);
          const onlyGame = seen.state === "broken" && isOff(id) && (await gameReadsBans(filesOf(id)));
          const begun = sessions.change(() => {
            const edit = begin();
            if (!edit) return null;
            const state = stateOf(id);
            if (state === "stopping" || state === "starting") throw new Refusal("busy");
            const open = openLine(id);
            if (state === "online" && !open) throw new Refusal(line(id)?.blocked === "full" ? "busy" : "noLine");
            const row = rowOf.get(id, edit.uuid);
            const { ban } = edit;
            if (ban && !row && bansOf(db, id).length >= MAX_ENTRIES) throw new Refusal("full");
            // Only the end is another one, and the game knows none.
            const stays = ban && row && row.expires === null && sameReason(row.reason, ban.reason);
            if (onlyGame && !open && !stays) throw new Refusal("notTaken");
            const earlier = triesOf.all(id).find(({ uuid }) => uuid === edit.uuid)?.reason;
            if (ban && !stays) startTry.run(id, edit.uuid, ban.reason);
            return { edit, open, row, stays, earlier };
          });
          if (!begun) return;
          const { edit, open, row, stays, earlier } = begun;
          const { uuid, name, ban } = edit;
          try {
            let entry: Banned | null = stays ? row! : null;
            if (open && !stays) entry = await inGame(id, open, edit, row !== undefined || seen.all.has(uuid), seen.all.get(uuid)?.created, earlier, by);
            else if (!stays) {
              if (ban) entry = { uuid, name, created: Math.floor(clock() / 1000) * 1000, source: SPECULA, expires: null, reason: safeText(ban.reason) || null };
              await write(id, [...(entry ? [entry] : []), ...bansOf(db, id).filter((one) => one.uuid !== uuid)], seen).catch((error: unknown) => {
                // Nothing of it is in the file.
                if (earlier === undefined) sessions.change(() => endTry.run(id, uuid));
                throw error;
              });
            }
            return await finish(id, edit, entry, row, by + times.most / 2);
          } catch (error) {
            if (isChanged(error) && tries < TRIES) continue;
            void look(id);
            throw isChanged(error) ? new Refusal("busy") : error instanceof RangeError ? new Refusal("full") : error;
          }
        }
      });
    },
  };
}

const TEXT = { type: "string" };
const BAN = { bodyLimit: 8192, schema: { body: object({ reason: TEXT, lasts: { type: ["integer", "null"] }, inDiscord: { anyOf: [{ type: "null" }, object({ name: TEXT, server: TEXT })] } }) } };
type Body = { reason: string; lasts: number | null; inDiscord: { name: string; server: string } | null };

/** For whoever has the right for players on that server. */
export function bans(app: FastifyInstance, parts: Parts) {
  const { db, sessions, log, live, mojang, steady, bans } = parts;
  type Route = { Params: { server: string; player: string }; Querystring: { page?: string } };
  const access = { access: { right: "players" } } as const;
  const find = createPlayerFinder(parts);
  const shown = (list: Player[], name: string) => {
    const at = shownPlayers(list).find((one) => samePlayer(one.shown, name));
    return at && { uuid: at.uuid, name: at.shown };
  };

  /** With ?page it is the one whose page has this name, whoever else is on a list under it. */
  app.put<Route & { Body: Body }>("/api/servers/:server/bans/:player", { config: access, ...BAN }, async (request, reply) => {
    const came = steady();
    const { params: { server, player: typed }, body: { lasts, inDiscord } } = request;
    const reason = plain(request.body.reason, MAX_REASON);
    if (!isServerName(typed) || !isBanTime(lasts)) throw new Refusal("invalid");
    const isForEver = (row: BanRow | undefined) => row !== undefined && row.until === null && row.expires === null;
    const [played, listed, banned, stays] = sessions.change(() => {
      const { account } = askAgain(parts, request);
      const all = bansOf(db, server);
      const at = shown(all, typed);
      const listed = shown(whitelistOf(db, server), typed);
      // Whoever plays under that name is meant, not someone on a list who had it before. Mojang knows no .Steve, so the last one who was there counts.
      const plays = shown(shownPlaying(db.prepare<[string], Parameters<typeof shownPlaying>[0]>("SELECT state, online FROM servers WHERE id = ?").get(server)!) ?? [], typed);
      const meant = request.query.page === undefined ? null : find(server, typed, pageRight(account, server));
      if (meant !== null) return [plays?.uuid === meant ? plays : undefined, { uuid: meant, name: typed }, undefined, false];
      const left = () => (listed || at || isPlayerName(typed) ? undefined : db.prepare<[string, string], Player>("SELECT uuid, name FROM seenPlayers WHERE server = ? AND name = ? COLLATE NOCASE ORDER BY lastSeen DESC LIMIT 1").get(server, typed));
      return [plays ?? left(), listed, at, isForEver(all.find(({ uuid }) => uuid === at?.uuid))];
    });
    const known = played ?? listed ?? banned;
    if (!known && !isPlayerName(typed)) throw new Refusal("invalid");
    let player: Player & { fresh?: boolean } = played ? { ...played, fresh: true } : known!;
    // Nothing would change for who is banned for ever, and someone else can have that name today.
    if (!known || (!played && !listed && stays && lasts === null && isPlayerName(typed))) {
      const today = await mojang.playerCalled(typed, request.me!.account.id).catch((error: unknown) => {
        if (known && error instanceof Refusal && error.code === "noSuchPlayer") return null;
        throw error;
      });
      if (today && today.uuid !== known?.uuid) player = { ...today, fresh: true };
    }
    await bans.change(
      server,
      () => {
        const { account } = askAgain(parts, request);
        const old = bansOf(db, server).find((one) => one.uuid === player.uuid);
        if (lasts === null && old && isForEver(old)) {
          // Nothing bans in Discord yet, and the page asked for it.
          if (inDiscord && !old.discord) {
            db.prepare("UPDATE bans SET discord = 'failed' WHERE server = ? AND uuid = ?").run(server, player.uuid);
            live.send({ type: "server", server: serverNow(parts, server) });
          }
          return null;
        }
        const until = lasts === null ? null : parts.clock() + lasts;
        const done = () => log.add(account, { kind: "banned", player: player.name, reason, ...(lasts !== null && { lasts }) }, server, player.uuid);
        return { ...player, by: account.id, ban: { reason, until, discord: inDiscord !== null }, done };
      },
      came,
    );
    return reply.code(204).send();
  });

  app.delete<Route>("/api/servers/:server/bans/:player", { config: access }, async (request, reply) => {
    const { server, player: typed } = request.params;
    await bans.change(server, () => {
      const { account } = askAgain(parts, request);
      const row = shown(bansOf(db, server), typed);
      if (!row) return null;
      return { uuid: row.uuid, name: row.name, by: account.id, ban: null, done: () => log.add(account, { kind: "unbanned", player: row.name }, server, row.uuid) };
    });
    return reply.code(204).send();
  });

  app.addHook("preClose", async () => bans.close());
}
