import { setTimeout as sleep } from "node:timers/promises";
import type { By, Deed } from "../../shared/activity.ts";
import { asTyped, lineProblem, tidyCommand } from "../../shared/command.ts";
import { tellAll } from "../../shared/commandText.ts";
import type { Account, ServerType } from "../../shared/contract.ts";
import { readGame } from "../../shared/game.ts";
import { versionRow } from "../../shared/minecraftVersions.ts";
import type { ServerState as State, Trouble } from "../../shared/server.ts";
import { isSetUp } from "./auth/gate.ts";
import type { ServerList, ServerState } from "./docker/helper.ts";
import type { Wanted } from "./docker/template.ts";
import { LIMITS, needRoom } from "./disk.ts";
import { DockerError, openDockerHelper, type DockerHelper, type DockerProblem } from "./dockerHelper.ts";
import { forgetServer } from "./forgetServer.ts";
import type { LISTS } from "./gameLists.ts";
import { greetHelper } from "./greetHelper.ts";
import { Refusal } from "./http/errors.ts";
import { writeLogSettings } from "./logSettings.ts";
import { hostCores } from "./newServer.ts";
import type { Parts } from "./parts.ts";
import type { Listed } from "./playerList.ts";
import { noteHour } from "./playHours.ts";
import { RconError } from "./rcon.ts";
import { serverFiles } from "./serverFiles.ts";
import { prepareStart, rconPasswordOf } from "./serverProperties.ts";
import { serverNow } from "./servers.ts";
import { watchServer, type WATCH } from "./serverWatch.ts";
import { savedStart } from "./settings.ts";
import { notePlayers } from "./whoPlays.ts";

/** What this file asks of the Docker helper. */
type Helper = Pick<DockerHelper, "list" | "state" | "logs" | "stats"> & { create(wanted: Wanted): Promise<unknown> } & Record<"start" | "stop" | "remove" | "join", (id: string) => Promise<unknown>>;
/** In ms. When Specula starts, the next server waits until this one is up or failed, but not longer than most, and then a little more: a small machine cannot start all at once. */
const COME_BACK = { look: 1000, most: 2 * 60_000, gap: 3000 };
/** In ms. waits: how long after a crash each new try comes, there is no other one after the last. calm: online for so long, it starts from the first one again. */
const CRASH = { waits: [10_000, 30_000, 60_000], calm: 10 * 60_000 };
/** In ms, when the disk has no room: how long the server may take to put the message into its chat, and how long the players have to read it. */
const ROOM = { answer: 3000, read: 5000 };
const NO_ROOM = "This server stops now because its disk is nearly full.";
/** In the game's chat, for everyone. */
const NO_ROOM_CHAT = [NO_ROOM, "Dieser Server stoppt jetzt, weil seine Festplatte fast voll ist."].map(tellAll);
/** Tests give their own helper, another port for RCON and shorter times. say writes one line into the log of the process. again: in ms, until Docker is asked again what became of a start or a stop. */
export type ControlOptions = { helper?: Helper | null; say?: (line: string) => void; longestLook?: number; pause?: number; tries?: number; again?: { first: number; longest: number }; comeBack?: typeof COME_BACK; crash?: typeof CRASH; room?: typeof ROOM; rconPort?: number; watch?: typeof WATCH; lists?: typeof LISTS };

/** How often a start goes out while nobody knows what became of it. */
const STARTS = 3;

type Kept = { type: ServerType; version: string; loader: string | null; installer: string | null; memory: number; cpu: number | null; port: number | null; shouldRun: number; state: State; restartAfterCrash: number; crashTries: number; nextTryAt: number | null; trouble: Trouble | null; stopOnLowDisk: number };
export type PowerAction = "start" | "stop" | "restart";

/** Nobody knows whether it was done. */
const UNKNOWN = new Set<DockerProblem>(["noHelper", "late", "answer", "docker"]);
const isUnknown = (error: unknown) => error instanceof DockerError && UNKNOWN.has(error.problem);
/** The disk got too full before it started. */
class NoRoom extends Error {}
/** Specula ends. What it was about goes on at the next start. */
class Closed extends Error {}
const isMoving = (state: State) => state === "starting" || state === "stopping";

function troubleOf(error: unknown): Trouble {
  if (!(error instanceof DockerError)) return "failed";
  if (error.problem === "port") return "portTaken";
  if (error.problem === "refused" && error.field === "port") return "noPort";
  return isUnknown(error) || error.problem === "old" ? "noDocker" : "failed";
}
/** Without a container, or from other values than are saved now, it has to be made new. */
const isMadeFrom = ({ outdated, wanted: made }: ServerState, wanted: Wanted) => !outdated && made !== null && (Object.keys(wanted) as (keyof Wanted)[]).every((key) => made[key] === wanted[key]);
/** Only 0 is a clean end. wasUp: it was seen running. Else 143, or no container, means that there was nothing to save yet. */
const isClean = (now: ServerState | null, wasUp: boolean) => (now === null ? !wasUp : now.exitCode === null || now.exitCode === 0 || (now.exitCode === 143 && !wasUp));
/** How a stop went, null when it was clean. */
const endOf = (now: ServerState | null, wasUp: boolean) => (isClean(now, wasUp) ? null : now?.outOfMemory ? "outOfMemory" : "unclean");
/** Docker says it of every process in the container. When it ended with 0 it was another one. */
const ranOut = (now: ServerState | null) => now !== null && now.outOfMemory && now.exitCode !== 0;

/** A command that ends the server, for Paper in capitals too. With a condition nobody knows whether it does, so that one is sent. */
const ENDS = /^(?:(?:minecraft:)?(?:execute|return) run )*(?:(?:minecraft:)?stop|(?<again>(?:spigot:)?restart(?: .*)?))$/i;
/** Who has restart as a command. Without a script of its own it only ends the server, and nobody starts it again. */
const RESTARTS = new Set<ServerType | undefined>(["Paper", "Purpur"]);
/** In ms. The page gives up after 30 seconds, and what it gave up must not run later. */
const LONGEST_WAIT = 20_000;
/** What the page hears when a command failed. */
function notAnswered(error: unknown) {
  if (!(error instanceof RconError)) throw error;
  return new Refusal(error.problem === "full" ? "full" : !error.mayHaveRun ? "noLine" : error.problem === "late" ? "noAnswer" : "mayHaveRun");
}
/** What stands before the command in the log. */
const FAILED = new Map([["full", "Not sent, the commands before it took too long"], ["noLine", "Not sent, the connection broke before"]]);
const plain = (text: string) => text.replace(/\u00a7[\da-fk-orx]/gi, "");
/**
 * Minecraft's answer as lines, without its colour codes: no page shows them. RCON glues messages together.
 * The place of a mistake is the end of the command, after "..." when it is long. Minecraft's own help is one usage after the other.
 */
function answerLines(text: string, command: string): string {
  const answer = plain(text).trimEnd();
  if (answer.endsWith("<--[HERE]")) {
    const body = answer.slice(0, -"<--[HERE]".length);
    const typed = plain(command);
    // At least 10 letters of the command follow the dots.
    const dots = [...body.matchAll(/(?=\.\.\.)/g)].find(({ index }) => body.length - index >= 13 && typed.endsWith(body.slice(index + 3)));
    const at = body.endsWith(typed) ? body.length - typed.length : dots?.index;
    return at && body[at - 1] !== "\n" ? `${answer.slice(0, at)}\n${answer.slice(at)}` : answer;
  }
  return /^(?:minecraft:)?help(?: |$)/.test(command) && answer.startsWith("/") ? answer.replace(/(?<=[^\n])\/(?=[a-z])/g, "\n/") : answer;
}

export type ServerControl = ReturnType<typeof createServerControl>;

/** Everything that happens to a server's container goes through here, nobody else calls the Docker helper, only usage.ts asks it for numbers. A server without a container is normal: its first start makes it. */
export function createServerControl(
  { config, db, clock, sessions, secrets, live, log, logs, bot, skins, whitelist, bans, operators, disk, joined }: Pick<Parts, "config" | "db" | "clock" | "sessions" | "secrets" | "live" | "log" | "logs" | "bot" | "skins" | "whitelist" | "bans" | "operators" | "disk"> & { joined(id: string): void },
  { helper = config.helperSocket === null ? null : openDockerHelper(config.helperSocket), say = console.log, longestLook = 20_000, pause = 10_000, tries, again = { first: 1000, longest: 30_000 }, comeBack: waits = COME_BACK, crash = CRASH, room = ROOM, rconPort = 25575, watch: times }: ControlOptions = {},
) {
  const row = db.prepare<[string], Kept>("SELECT type, version, loader, installer, memory, cpu, port, shouldRun, state, restartAfterCrash, crashTries, nextTryAt, trouble, stopOnLowDisk FROM servers WHERE id = ? AND removedAt IS NULL");
  const isThere = (id: string) => row.get(id) !== undefined;

  const closed = new AbortController();
  const busy = new Set<string>();
  /** One action at a time for each server, a second one is refused. Backup and restore belong in here too. Read the state again after every await. */
  async function alone<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(id)) throw new Refusal("busy");
    busy.add(id);
    try {
      return await work();
    } finally {
      busy.delete(id);
    }
  }

  /** The page waits half a minute, so it hears of a slow Docker before. */
  async function soon<T>(work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new DockerError("late")), longestLook)));
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  }
  /** Null without a container. Throws a DockerError when nobody can tell. */
  const look = (id: string): Promise<ServerState | null> => soon(helper!.state(id));
  /** Throws noDocker when nobody can tell. Without a helper there are no containers. */
  const isRunning = async (id: string) =>
    helper !== null &&
    ((
      await look(id).catch((error: unknown) => {
        throw error instanceof DockerError ? new Refusal("noDocker") : error;
      })
    )?.running ??
      false);

  /** What is saved of it now. Ask again after every await: throws when Specula ends or the server is gone. */
  function keptOf(id: string): Kept {
    if (closed.signal.aborted) throw new Closed();
    const kept = row.get(id);
    if (!kept) throw new Error("This server is not there any more.");
    return kept;
  }
  const write = db.prepare("UPDATE servers SET state = @state, stateSince = @since, trouble = iif(@trouble IS NULL AND @shouldRun IS NULL AND @state IN ('starting', 'online', 'stopping') AND trouble = 'outOfMemory', trouble, @trouble), shouldRun = coalesce(@shouldRun, shouldRun), crashTries = coalesce(@tries, iif(@shouldRun IS NULL, crashTries, 0)), nextTryAt = @nextTryAt, ranWith = iif(@fresh, NULL, ranWith), online = iif(@fresh OR (@state = 'stopping' AND state = 'starting'), NULL, online) WHERE id = @id AND removedAt IS NULL");
  /** Who is saved can be from before Specula started. */
  const forgetPlayers = db.prepare("UPDATE servers SET online = NULL WHERE id = ?");
  /** Writes how it is now and tells the pages. shouldRun left out stays as it is, given it also ends the count of tries after a crash. A wait for the next try ends with every other state. fresh: what it ran with and who played does not count any more. That it ran out of memory stays until someone starts, stops or restarts it, or it starts again with more memory: the new tries after a crash would hide it within seconds, and a stop for the disk would too. Who plays on one that is starting counts only once it is up. */
  function put(id: string, state: State, { trouble = null, shouldRun, since = clock(), fresh = state === "offline" || state === "crashed", tries = null, nextTryAt = null }: { trouble?: Trouble | null; shouldRun?: boolean; since?: number; fresh?: boolean; tries?: number | null; nextTryAt?: number | null } = {}) {
    if (!write.run({ id, state, since, trouble, shouldRun: shouldRun === undefined ? null : Number(shouldRun), fresh: Number(fresh), tries, nextTryAt }).changes) return;
    live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
    if (!isMoving(state)) void operators.look(id);
  }
  const writeRanOut = db.prepare("UPDATE servers SET trouble = iif(@ranOut, 'outOfMemory', NULL) WHERE id = @id AND (trouble IS 'outOfMemory') <> @ranOut AND removedAt IS NULL");
  /** That the container from before ran out of memory, or that the new one has more than it had. */
  function putRanOut(id: string, ranOut: boolean) {
    if (writeRanOut.run({ id, ranOut: Number(ranOut) }).changes) live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
  }
  const nap = (ms: number) => sleep(ms, undefined, { signal: closed.signal, ref: false }).catch(() => {});
  /** Whose end is being written. None of their containers begins to run meanwhile. */
  const writing = new Set<string>();
  /** For how something ended, inside alone. A full disk would leave it on its way for good, so it tries until it is written. */
  async function written(id: string, work: () => void) {
    for (let pause = again.first, told = false; ; pause = Math.min(2 * pause, again.longest), told = true) {
      keptOf(id);
      try {
        return sessions.change(work);
      } catch (error) {
        if (!told) say(`Write the state of the server ${id}: ${String(error)}. Specula tries again.`);
      }
      writing.add(id);
      await nap(pause);
      writing.delete(id);
    }
  }

  /** Who plays, as the server just said. Inside a change. */
  function plays(id: string, players: Listed[]) {
    noteHour({ db, clock }, id, players.length);
    // Before it is up the pages do not show them.
    if (notePlayers(db, id, players, clock(), skins.seen) && row.get(id)?.state !== "starting") live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
    sessions.after(() => joined(id));
  }

  const watched = new Map<string, ReturnType<typeof watchServer>>();
  function unwatch(id: string) {
    watched.get(id)?.stop();
    watched.delete(id);
  }
  /** From now on the pages hear when it is up and when it ends. deed goes into the log once it is up, null when nobody started it just now. */
  function watch(id: string, by: By, deed: Deed | null, trouble: Trouble | null, since?: number) {
    unwatch(id);
    let password: string | null = null;
    try {
      password = rconPasswordOf({ db, secrets }, id);
    } catch {
      // It was locked with another key.
    }
    let heard = false;
    const watching = watchServer({
      helper: helper!,
      id,
      password,
      port: rconPort,
      saved: () => savedStart(db, id),
      say,
      plays(players) {
        sessions.change(() => plays(id, players));
        heard = true;
      },
      isUp() {
        if (row.get(id)?.state !== "starting") return whitelist.again(id);
        if (!heard) forgetPlayers.run(id);
        put(id, "online", { trouble, since });
        calmDown(id);
        if (deed) log.add(by, deed, id);
        // Changes that came while it started.
        void whitelist.look(id);
        void bans.look(id);
      },
      ended(now) {
        // All of it or nothing: when it cannot be written, this comes again.
        sessions.change(() => {
          const kept = row.get(id);
          if (!kept) return;
          // Someone wanted it off, only Docker did not manage it back then.
          if (!kept.shouldRun) return hasStopped(id, "server", endOf(now, kept.state === "online"));
          const failed = deed !== null && kept.state === "starting";
          hasCrashed(id, kept, failed ? by : "server", failed ? "startFailed" : "crashed", ranOut(now) ? "outOfMemory" : null);
        });
        watched.delete(id);
      },
      times,
    });
    watched.set(id, watching);
  }

  const ranOutBefore = (kept?: Kept) => (kept?.trouble === "outOfMemory" ? kept.trouble : null);
  function hasStopped(id: string, by: By, trouble: ReturnType<typeof endOf>, kind: "stopped" | "diskStopped" = "stopped") {
    // Once more: with a full disk nobody could write it before.
    // That it ran out of memory is only still there when nobody pressed Stop.
    put(id, "offline", { trouble: trouble ?? ranOutBefore(row.get(id)), shouldRun: false });
    log.add(by, { kind, ...(trouble && { unclean: true }) }, id);
  }

  /** One for each server: the wait for the next try, or for the end of the count while it is online. What is saved decides once it is over, so one that is out of date does nothing. */
  const timers = new Map<string, NodeJS.Timeout>();
  function later(id: string, ms: number, work: () => Promise<unknown>) {
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      if (isThere(id)) void attempt(id, "Start again after a crash", work);
    }, ms).unref());
  }
  /** It ended while it should run, or a new try did not work. Inside a change. Every crash comes through here: kind is what the log says of the first one. */
  function hasCrashed(id: string, { restartAfterCrash, crashTries: tries }: Kept, by: By, kind: "crashed" | "startFailed", trouble: Trouble | null = null) {
    const wait = restartAfterCrash ? crash.waits[tries] : undefined;
    const due = clock() + (wait ?? 0);
    put(id, "crashed", wait === undefined ? { trouble, shouldRun: false } : { trouble, nextTryAt: due });
    if (wait !== undefined) sessions.after(() => later(id, wait, () => tryAgain(id, due)));
    if (!tries) log.add(by, { kind }, id);
    else if (wait === undefined) log.add("server", { kind: "staysDown" }, id);
  }
  /** The try that is saved for due, unless someone ended that wait. Until Docker answers it still counts as waiting, so it can be stopped or started. */
  async function tryAgain(id: string, due: number) {
    const isDue = () => row.get(id)?.nextTryAt === due;
    if (!isDue()) return;
    await known(id);
    const work = async () => {
      let goes = false;
      await written(id, () => {
        goes = isDue();
        if (goes) put(id, "starting", { tries: keptOf(id).crashTries + 1 });
      });
      if (goes) await run(id, "server", null);
    };
    await alone(id, work).catch((error: unknown) => {
      if (!(error instanceof Refusal && error.code === "busy")) throw error;
      // Such as a removal that can still fail.
      later(id, again.first, () => tryAgain(id, due));
    });
  }
  /** It is online, so the count ends soon. */
  function calmDown(id: string) {
    if (!row.get(id)?.crashTries) return;
    later(id, crash.calm, () => written(id, () => db.prepare("UPDATE servers SET crashTries = 0 WHERE id = ? AND state = 'online'").run(id)));
  }

  /** Whether the image of this version is there, or can be loaded and leaves enough free. Only a short disk has Docker asked. */
  async function hasImageRoom({ type, version }: Pick<Kept, "type" | "version">) {
    if (!helper || disk.fits(LIMITS.image).fits) return true;
    const java = versionRow(type, version)?.java;
    return (await soon(helper.list())).images.some((one) => one === java);
  }
  async function make(wanted: Wanted) {
    if (!db.prepare("SELECT 1 FROM eula").get()) throw new Error("Nobody accepted Minecraft's terms.");
    if (!(await hasImageRoom(wanted))) throw new NoRoom("The disk has no room for the image of this version.");
    keptOf(wanted.id);
    await helper!.create(wanted).catch(async (error: unknown) => {
      if (!(error instanceof DockerError && error.problem === "exists")) throw error;
      // Half of one is left.
      await helper!.remove(wanted.id);
      keptOf(wanted.id);
      await helper!.create(wanted);
    });
  }
  /** Only for one that stands still: its container as it is saved now, with the files it reads when it starts. */
  async function prepare(id: string, now: ServerState | null) {
    const { type, version, loader, installer, memory, cpu, port } = keptOf(id);
    if (port === null) throw new DockerError("refused", "port");
    // Docker refuses more cores than there are, and the machine can be a smaller one now.
    const wanted = { id, type, version, loader, installer, map: false, memory, cpu: cpu && Math.min(cpu, hostCores()), port };
    const fits = now !== null && isMadeFrom(now, wanted);
    if (now && !fits) {
      await helper!.remove(id);
      keptOf(id);
    }
    if (!fits) await make(wanted);
    if (now?.wanted && now.wanted.memory < memory) putRanOut(id, false);
    await whitelist.beforeStart(id);
    await bans.beforeStart(id);
    // Also waits for one who is being taken off the list.
    await operators.look(id);
    keptOf(id);
    const saved = savedStart(db, id);
    await prepareStart({ config, db, secrets }, id, saved);
    db.prepare("UPDATE servers SET ranWith = ? WHERE id = ? AND removedAt IS NULL").run(JSON.stringify({ game: readGame(saved.game), version, memory, cpu }), id);
    await writeLogSettings(serverFiles(config.dataDir, id), { type, version });
    keptOf(id);
  }
  /** Asks Docker until it answers. */
  async function known(id: string) {
    for (let pause = again.first; ; pause = Math.min(2 * pause, again.longest)) {
      try {
        const now = await look(id);
        keptOf(id);
        return now;
      } catch (error) {
        if (!(error instanceof DockerError)) throw error;
      }
      await nap(pause);
      keptOf(id);
    }
  }

  function checkRoom() {
    if (disk.isShort()) throw new NoRoom("The disk is nearly full.");
  }
  /** Inside alone, after put said starting. Comes back once Docker has started it, watch tells the rest. One that runs already is only followed. */
  async function run(id: string, by: By, deed: Deed | null, trouble: Trouble | null = null) {
    try {
      if (!helper) throw new DockerError("noHelper");
      // Only someone at the page does not wait for a slow Docker.
      let now = await (by === "server" ? known(id) : look(id));
      const ran = now?.running ?? false;
      let begun = clock();
      if (!ran) {
        // It ended while Specula was off. Before prepare, which knows whether it has more now.
        if (by === "server" && deed?.kind === "started" && ranOut(now)) putRanOut(id, true);
        checkRoom();
        await prepare(id, now);
        // That can take minutes.
        checkRoom();
        begun = clock();
        for (let left = STARTS; ; left--) {
          let failed: unknown;
          await helper.start(id).catch((error: unknown) => (failed = error));
          if (failed && !isUnknown(failed)) throw failed;
          now = await known(id);
          if (!failed || now?.running) break;
          // Docker may still be at it. A start of one that runs does nothing.
          if (left > 1) await nap(again.first);
          else {
            // So that it does not run later with nobody following it.
            const off = await halt(id, false).catch((error: unknown) => {
              if (!(error instanceof DockerError)) throw error;
            });
            if (off !== undefined) throw failed;
            // Docker cannot stop it, so it runs.
            now = await known(id);
            break;
          }
          keptOf(id);
        }
      }
      keptOf(id);
      // Also of one that ended at once: its log says why.
      logs.follow(helper, id, now?.running && now.since !== null ? now.since : begun);
      watch(id, by, deed, trouble, ran ? (now!.since ?? undefined) : undefined);
      // It got too full meanwhile, or this one ran before Specula did.
      if (disk.isShort()) stopForRoom();
    } catch (error) {
      if (error instanceof Closed || closed.signal.aborted) return;
      disk.failed(error);
      say(`Start the server ${id}: ${String(error)}`);
      const why = troubleOf(error);
      await written(id, () => {
        const kept = keptOf(id);
        if (error instanceof NoRoom) {
          // Someone starts it again, it does not come back by itself. How it ended before stays.
          put(id, kept.crashTries ? "crashed" : "offline", { trouble: kept.trouble, shouldRun: false });
          return log.add("server", { kind: "diskKeptOff" }, id);
        }
        // A new try after a crash, or one that Specula's own start made in the middle of them.
        if (by === "server" && kept.crashTries) return hasCrashed(id, kept, by, "crashed", why);
        // Started by itself and nobody could ask Docker: the next start of Specula tries again.
        put(id, "offline", { trouble: why, shouldRun: by === "server" && why === "noDocker" ? undefined : false });
        log.add(by, { kind: "startFailed" }, id);
      });
    }
  }

  /** Inside alone, after put said stopping. Comes back once Docker says that it stands still, with how it ended. Its log is read to the end meanwhile. Throws when Docker cannot stop it. */
  async function halt(id: string, wasUp: boolean) {
    const spared = watched.get(id)?.spared();
    unwatch(id);
    let told = false;
    for (let pause = again.first; ; pause = Math.min(2 * pause, again.longest)) {
      let failed: unknown;
      await helper?.stop(id).catch((error: unknown) => (failed = error));
      keptOf(id);
      const now = await (helper ? look(id) : null)?.catch(() => undefined);
      keptOf(id);
      if (now === null || now?.running === false) return endOf(now && spared ? { ...now, outOfMemory: false } : now, wasUp);
      if (now && failed && !isUnknown(failed)) throw failed;
      if (!told) say(`Stop the server ${id}: ${failed ? String(failed) : "it still runs"}. Specula tries again.`);
      told = true;
      await nap(pause);
      keptOf(id);
    }
  }
  /** stands: for a stop that makes room on the disk, called once it stands still and before that is written. */
  async function stop(id: string, by: By, wasUp: boolean, restart = false, stands?: () => void) {
    let ended: ReturnType<typeof endOf>;
    try {
      ended = await halt(id, wasUp).finally(stands);
    } catch (error) {
      if (error instanceof Closed || closed.signal.aborted) return;
      say(`Stop the server ${id}: ${String(error)}`);
      await written(id, () => put(id, wasUp ? "online" : "starting", { trouble: "notStopped" }));
      return watch(id, by, null, "notStopped");
    }
    if (!restart) return written(id, () => hasStopped(id, by, ended, stands && "diskStopped"));
    await written(id, () => {
      // Now: nobody knows yet whether it comes up again.
      if (ended) log.add(by, { kind: "stopped", unclean: true }, id);
      put(id, "starting", { trouble: ended, fresh: true });
    });
    // That it ran out of memory stays by itself, until it has more.
    await run(id, by, { kind: "restarted" }, ended === "outOfMemory" ? null : ended);
  }

  /** Those that stop because the disk has no room, and when each stands still. */
  const leaving = new Map<string, Promise<void>>();
  const isUp = (state: State) => state === "online" || state === "starting";
  const hasToStop = ({ state, stopOnLowDisk }: Pick<Kept, "state" | "stopOnLowDisk">) => isUp(state) && (disk.level() === "full" || (disk.isShort() && stopOnLowDisk === 1));
  /** Stops all that have to, side by side, as if someone had pressed Stop. Needs no write before Docker is asked. Null when none runs. */
  function stopForRoom() {
    // When it is full, the one that is being stopped counts too.
    const ids = all().flatMap((kept) => (hasToStop(kept) || (disk.level() === "full" && kept.state === "stopping") ? [kept.id] : []));
    return ids.length ? Promise.all(ids.map((id) => leaving.get(id) ?? makeRoom(id))) : null;
  }
  function makeRoom(id: string) {
    const still = new Promise<void>((stands) => {
      const work = async () => {
        // The write that failed is over by then.
        await null;
        while (busy.has(id) && !writing.has(id) && !closed.signal.aborted) await nap(again.first);
        if (busy.has(id) || !hasToStop(keptOf(id))) return;
        await alone(id, async () => {
          if (keptOf(id).state === "online") await tellPlayers(id);
          // The switch can be off by now.
          const kept = keptOf(id);
          if (!hasToStop(kept)) return;
          const { state } = kept;
          // Minecraft does not log what it was told to say.
          logs.write(id, NO_ROOM, "Specula", "warn");
          await note(id, "stopping", { trouble: ranOutBefore(kept), shouldRun: false });
          await stop(id, "server", state === "online", false, stands);
        });
      };
      void attempt(id, "Make room on the disk, stop the server", work).finally(() => {
        leaving.delete(id);
        stands();
      });
    });
    leaving.set(id, still);
    return still;
  }
  async function tellPlayers(id: string) {
    const line = watched.get(id)?.ownLine();
    if (!line) return;
    // One that does not answer stops too.
    await Promise.all(NO_ROOM_CHAT.map((text) => line.send(text, room.answer))).catch(() => {});
    if (disk.level() !== "full") await nap(room.read);
  }
  disk.beforeFull(stopForRoom);
  disk.onChange(() => {
    // Also while it is full: Docker can have refused one.
    if (disk.isShort()) stopForRoom();
  });

  /** Container and network of a removed server. False: there was nothing any more. Throws a DockerError. */
  async function takeAway(id: string) {
    try {
      await helper?.remove(id);
      return true;
    } catch (error) {
      if (error instanceof DockerError && error.problem === "missing") return false;
      throw error;
    }
  }

  /** One that fails keeps no other one from its turn. */
  const attempt = (id: string, what: string, work: () => Promise<unknown>) =>
    work().catch((error: unknown) => {
      // Someone does something with it right now, or Specula ends.
      if (!(error instanceof Refusal && error.code === "busy") && !closed.signal.aborted) say(`${what} ${id}: ${String(error)}`);
    });
  /** put, for when Specula starts: with a full disk the rest still goes on. */
  const note = (...what: Parameters<typeof put>) => attempt(what[0], "Write the state of the server", async () => put(...what));
  /** What is saved of every server, the oldest first. */
  const all = () => db.prepare<[], Pick<Kept, "shouldRun" | "state" | "crashTries" | "nextTryAt" | "stopOnLowDisk"> & { id: string }>("SELECT id, shouldRun, state, crashTries, nextTryAt, stopOnLowDisk FROM servers WHERE removedAt IS NULL ORDER BY createdAt, rowid").all();

  /** After a start of Specula or of the machine: follows what runs, finishes what broke off and starts what should run and does not. */
  async function comeBack(running: Set<string>) {
    /** Only when nobody did something with it since. */
    const pickUp = (id: string, shouldRun: boolean, state: State, work: () => Promise<unknown>) =>
      attempt(id, "Pick up the server", async () => {
        const before = keptOf(id).state;
        // Before its turn, so that it can be stopped while Docker does not answer.
        await known(id);
        await alone(id, async () => {
          const kept = keptOf(id);
          if (watched.has(id) || kept.state !== before || Boolean(kept.shouldRun) !== shouldRun) return;
          // What one ran with counts as long as it does.
          await note(id, state, { fresh: state === "starting" && !running.has(id) });
          await work();
        });
      });
    /** One that Docker was told to stop, or that it could not. */
    const finish = async (id: string, restart: boolean) => {
      const now = await known(id);
      if (now?.running) logs.follow(helper!, id, now.since ?? clock());
      await stop(id, "server", true, restart);
    };
    /** One that broke off at its stop. */
    const restart = (id: string) => pickUp(id, true, "stopping", () => finish(id, true));
    const now = all();
    const others = Promise.all(
      now.map(async ({ id, shouldRun, state }) => {
        if (running.has(id)) {
          // A stop takes minutes.
          if (!shouldRun) return void pickUp(id, false, "stopping", () => finish(id, false));
          return state === "stopping" ? void restart(id) : pickUp(id, true, "starting", () => run(id, "server", null));
        }
        // It ended while Specula was off.
        if (!shouldRun && isMoving(state)) return pickUp(id, false, "stopping", () => stop(id, "server", state === "stopping"));
      }),
    );
    // One that waits after a crash waits on, but never longer: the clock can have been set back.
    const turns = now.filter(({ id, shouldRun, crashTries, nextTryAt }) => {
      if (!shouldRun || running.has(id)) return false;
      const wait = crash.waits[crashTries] ?? 0;
      if (nextTryAt === null || !wait || nextTryAt <= clock()) return true;
      // The pages count down to what is saved.
      if (nextTryAt > clock() + wait)
        void attempt(id, "Shorten the wait of", async () => {
          db.prepare("UPDATE servers SET nextTryAt = ? WHERE id = ?").run(clock() + wait, id);
          live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
        });
      const due = row.get(id)!.nextTryAt!;
      later(id, Math.min(due - clock(), wait), () => tryAgain(id, due));
      return false;
    });
    // One that Docker tells nothing about keeps no other one from its turn.
    await Promise.race([others, nap(waits.most)]);
    for (const { id, state, nextTryAt } of turns) {
      let begun = false;
      void (nextTryAt !== null ? attempt(id, "Start again after a crash", () => tryAgain(id, nextTryAt)) : state === "stopping" ? restart(id) : pickUp(id, true, "starting", () => run(id, "server", { kind: "started" }))).then(() => (begun = true));
      for (let waited = 0; waited < waits.most && !closed.signal.aborted && (!begun || row.get(id)?.state === "starting"); waited += waits.look) await nap(waits.look);
      await nap(waits.gap);
      if (closed.signal.aborted) return;
    }
  }

  /** Compares what Docker has with the servers there are. Before the setup is done nothing goes: without a database nobody can tell whose containers they are. */
  async function compare({ servers }: ServerList) {
    if (!isSetUp({ db })) return;
    const each = servers.flatMap(({ id, running }) => {
      if (isThere(id)) return [];
      return attempt(id, "Take away the container of no server,", () =>
        alone(id, async () => {
          if (running) await helper!.stop(id);
          // Someone can have removed it since the list came.
          if (await takeAway(id)) log.add("server", { kind: "containerRemoved" }, id);
        }),
      );
    });
    // Of a removal that broke off halfway only the network is left, which is not in the list. One after the other, they become many.
    const rest = db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NOT NULL").pluck().all().filter((id) => !servers.some((one) => one.id === id));
    const networks = async () => {
      for (const id of rest) if (!closed.signal.aborted) await attempt(id, "Take away the network of the removed server", () => alone(id, () => takeAway(id)));
    };
    await Promise.all([...each, networks(), comeBack(new Set(servers.flatMap(({ id, running }) => (running ? [id] : []))))]);
  }

  return {
    /** At each start, in the background: one line in the log about the helper, then compare, which also brings the servers back. It can come minutes later: it is asked again and again, with a new line only when the answer is another one. */
    async begin() {
      // Specula was off, so nobody knows. Without a helper none runs.
      for (const { id, state } of all()) {
        if (state === "online" || (!helper && isMoving(state))) await note(id, helper ? "starting" : "offline");
        else if (state === "stopping") await attempt(id, "Write the state of the server", async () => (forgetPlayers.run(id), live.send({ type: "server", server: serverNow({ db, config, clock }, id) })));
      }
      if (!helper) return;
      await disk.looked();
      let said = "";
      for (let first = true; !closed.signal.aborted; first = false) {
        const { line, found } = await greetHelper(helper, first ? { tries } : { tries: 1 });
        if (closed.signal.aborted) return;
        if (line !== said) say((said = line));
        if (found) return compare(found);
        await sleep(pause, undefined, { signal: closed.signal, ref: false }).catch(() => {});
      }
    },
    /** Nothing new begins any more. The Minecraft servers run on. */
    close() {
      closed.abort();
      for (const id of [...watched.keys()]) unwatch(id);
      for (const timer of timers.values()) clearTimeout(timer);
    },

    /** Before a person's start or restart: nothing stops for an image that has no room. Throws noRoom, and says how much is missing only when ask gives an overall admin. */
    async checkImage(id: string, ask?: () => Account) {
      const kept = row.get(id);
      // power says it.
      if (!kept || disk.isShort()) return;
      const fits = await hasImageRoom(kept).catch((error: unknown) => {
        // The start itself tells of it.
        if (error instanceof DockerError) return true;
        throw error;
      });
      if (fits) return;
      sessions.change(() => {
        if (!ask?.().admin) throw new Refusal("noRoom");
        needRoom(disk, LIMITS.image);
      });
    },

    /**
     * Begins it and comes back at once with the state from then on. The end comes with the live data: online, or offline or crashed with the trouble. Whether it should run is written before Docker is asked.
     * ask says who wants it and throws when they may not, it is called inside the change.
     */
    power(id: string, action: PowerAction, ask: () => Account): State {
      const begun = sessions.change(() => {
        const by = ask();
        const { state, shouldRun } = keptOf(id);
        if (busy.has(id) || (isMoving(state) && action !== "stop")) throw new Refusal("busy");
        if (action === "start" && state === "online") return { state };
        if (action !== "stop" && disk.isShort()) {
          // What is missing tells how much is free on the whole disk.
          if (!by.admin) throw new Refusal("noRoom");
          needRoom(disk, 0);
        }
        if (action === "stop") {
          if (state === "offline" || state === "crashed") {
            // How it ended stays. Only one that would come back changes, also one that waits for a new try.
            if (shouldRun) {
              db.prepare("UPDATE servers SET shouldRun = 0, crashTries = 0, nextTryAt = NULL WHERE id = ?").run(id);
              log.add(by, { kind: "stopped" }, id);
              live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
            }
            return { state };
          }
          put(id, "stopping", { shouldRun: false });
          return { state: "stopping" as const, work: () => stop(id, by, state !== "starting") };
        }
        if (action === "restart" && state === "online") {
          // It is off after a stop that Docker refused.
          put(id, "stopping", { shouldRun: true });
          return { state: "stopping" as const, work: () => stop(id, by, true, true) };
        }
        put(id, "starting", { shouldRun: true });
        return { state: "starting" as const, work: () => run(id, by, { kind: "started" }) };
      });
      if (begun.work) alone(id, begun.work).catch((error: unknown) => closed.signal.aborted || say(`${action} ${id}: ${String(error)}`));
      return begun.state;
    },

    /** The switch for a disk that is nearly full, on counts at once. ask as for power. */
    stopOnLowDisk(id: string, on: boolean, ask: () => Account) {
      sessions.change(() => {
        const by = ask();
        if (!isThere(id)) throw new Refusal("unknown");
        if (!db.prepare("UPDATE servers SET stopOnLowDisk = @on WHERE id = @id AND stopOnLowDisk <> @on").run({ id, on: Number(on) }).changes) return;
        log.add(by, { kind: "diskStop", on }, id);
        live.send({ type: "settings", serverId: id });
        live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
        sessions.after(() => void stopForRoom());
      });
    },

    /** The switch for crashes. Off also ends a wait for the next try, and on brings nothing back that stays down. ask as for power. */
    restartAfterCrash(id: string, on: boolean, ask: () => Account) {
      sessions.change(() => {
        const by = ask();
        if (Boolean(keptOf(id).restartAfterCrash) === on) return;
        db.prepare("UPDATE servers SET restartAfterCrash = ?, shouldRun = iif(nextTryAt IS NULL, shouldRun, 0), crashTries = 0, nextTryAt = NULL WHERE id = ?").run(Number(on), id);
        log.add(by, { kind: "crashRestart", on }, id);
        live.send({ type: "settings", serverId: id });
        live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
      });
    },

    /**
     * Sends what someone typed and comes back once the server answered. Everyone with the console sees both in the log. Never sent twice.
     * ask as for power. The entry in the activity log comes first: nothing runs without one.
     */
    async command(id: string, typed: string, ask: () => Account): Promise<void> {
      const command = tidyCommand(typed);
      if (lineProblem(command)) throw new Refusal("invalid");
      const begin = () => {
        const by = ask();
        const { state } = keptOf(id);
        if (state !== "online") throw new Refusal(state === "starting" ? "starting" : "notRunning");
        log.add(by, { kind: "command", text: command }, id);
        sessions.after(() => logs.write(id, `> ${asTyped(command)}`, "Console"));
        return by;
      };
      // Sent as a command it would look like a crash, and nobody would end a server that hangs.
      const ends = ENDS.exec(command);
      const again = Boolean(ends?.groups?.again);
      if (ends && (!again || RESTARTS.has(row.get(id)?.type))) {
        if (again) await this.checkImage(id);
        return void this.power(id, again ? "restart" : "stop", begin);
      }
      const line = sessions.change(() => {
        begin();
        const found = watched.get(id)?.line();
        if (!found || found.blocked) throw new Refusal(found?.blocked === "full" ? "full" : "noLine");
        return found;
      });
      try {
        const answer = answerLines(await line.send(command, LONGEST_WAIT), asTyped(command));
        if (answer) logs.write(id, answer, "Server thread", answer.endsWith("<--[HERE]") ? "error" : "info");
      } catch (error) {
        const refusal = notAnswered(error);
        logs.write(id, `${FAILED.get(refusal.code) ?? "No answer, it may have run"}: ${asTyped(command)}`, "Specula", "warn");
        throw refusal;
      } finally {
        // It can have been /op.
        void operators.look(id);
      }
    },

    /** The way to its console for commands of Specula itself, null before it was opened. No plugin takes them over. */
    ownLine: (id: string) => watched.get(id)?.ownLine() ?? null,
    plays,

    /** Some were saved: a server that runs gets them at once, any other one when it is up. */
    setRules: (id: string) => watched.get(id)?.setRules(),

    /** Removes a server that stands still. ask says who wants it and throws when they may not, it is called again in the change. Comes back once nobody sees the server any more, its container goes right after. When that fails the next start does it. */
    remove(id: string, ask: (how?: { confirmed: true }) => Account): Promise<void> {
      return new Promise((resolve, reject) => {
        sessions.change(() => {
          ask();
          if (!isThere(id)) throw new Refusal("unknown");
        });
        const work = async () => {
          if (await isRunning(id)) throw new Refusal("running");
          sessions.change(() => {
            // The password last, so that nobody types it for nothing.
            const me = ask({ confirmed: true });
            // Before the pages hear it, so no line comes after. A removal that fails keeps them.
            sessions.after(() => {
              unwatch(id);
              logs.forget(id);
            });
            live.removed(id);
            log.add(me, { kind: "serverRemoved" }, id);
            forgetServer(db, id, clock());
            // Its Discord server is free again.
            bot.changed();
            // Their roles there are gone.
            live.send({ type: "accounts" });
          });
          resolve();
          await takeAway(id).catch((error: unknown) => say(`The container of the removed server ${id} is still there, the next start of Specula takes it away. ${String(error)}.`));
        };
        alone(id, work).catch(reject);
      });
    },
  };
}
