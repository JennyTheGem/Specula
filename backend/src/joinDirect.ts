import { setTimeout as sleep } from "node:timers/promises";
import { newToken } from "./http/cookies.ts";
import { Refusal } from "./http/errors.ts";
import { askProblem, hashOf, useUp } from "./joinLinks.ts";
import { closeRequests, read, type Form, type Sent } from "./joinRequests.ts";
import type { Parts } from "./parts.ts";
import { serverNow, whitelistOf } from "./servers.ts";
import { putOn } from "./whitelist.ts";

/**
 * Puts whoever sent the form of a link that lets in at once on the whitelist. came: when the form did, by steady. warn hears of an error, a stranger only reads later.
 * Throws only for a lookup that did not work. Any other later counts the name, or whoever waits in vain could use up the lookups.
 */
export async function letIn(parts: Parts, token: string, server: string, form: Form, came: number, warn: (error: unknown) => void): Promise<Sent> {
  const turn: Turn = { came: false, asks: false, late: false };
  const work = enter(parts, token, server, form, came, warn, turn);
  const end = new AbortController();
  const late = async () => {
    await sleep(parts.whitelist.strangersWait, undefined, { signal: end.signal, ref: false });
    if (turn.came) return work;
    turn.late = true;
    return turn.asks ? work : "later";
  };
  try {
    return await Promise.race([work, late()]);
  } finally {
    end.abort();
  }
}

/** came: they are being put on the list. asks: Mojang is asked, and that is waited for, or the name would count although it did not answer. late: they did not come in time, and nothing may follow. */
type Turn = { came: boolean; asks: boolean; late: boolean };

async function enter(parts: Parts, token: string, server: string, form: Form, came: number, warn: (error: unknown) => void, turn: Turn): Promise<Sent> {
  const { db, bans, clock, live, log, mojang, sessions, whitelist } = parts;
  const isOnItsWay = db.prepare("SELECT 1 FROM banTries WHERE server = ? AND uuid = ?");
  /** Why they do not get in, as it is now. */
  const problem = (player: { name: string; uuid?: string }) => {
    const link = read(parts, token, form);
    if (typeof link === "string") return link;
    const known = askProblem(parts, link, player);
    if (known === "refused" || player.uuid === undefined) return known;
    // A ban that is on its way can still fail.
    return isOnItsWay.get(server, player.uuid) ? "later" : known;
  };

  // Someone can have taken them off in the game just now.
  if (problem(form) === "listed") await whitelist.strangers(server, async () => void (turn.late || (await whitelist.look(server))));
  if (turn.late) return "later";
  const before = problem(form);
  if (before) return before;
  turn.asks = true;
  const player = await mojang.playerCalled(form.name);
  turn.asks = false;
  if (turn.late) return "later";

  const got = { answer: "" };
  let maker = "";
  const logged = () => log.add("server", { kind: "joinedByLink", player: player.name, account: maker }, server, player.uuid);
  const done = () => {
    // The game can have taken seconds. By now they are on the list, anything else is in the way.
    if (problem(player) !== "listed") throw new Refusal("gone");
    useUp(db, token);
    closeRequests(db, server, [player.uuid], clock());
    got.answer = newToken();
    db.prepare("INSERT INTO joinAnswers (tokenHash, server, uuid, name, accepted, at) VALUES (?, ?, ?, ?, 1, ?)").run(hashOf(got.answer), server, player.uuid, player.name, clock());
    logged();
  };
  const begin = () => {
    if (turn.late) return null;
    turn.came = true;
    if (problem(player)) return null;
    maker = db.prepare<[Buffer], string>("SELECT accounts.name FROM joinLinks JOIN accounts ON accounts.id = maker WHERE tokenHash = ?").pluck().get(hashOf(token))!;
    return putOn(parts, server, player, done);
  };
  const work = async () => {
    // A ban holds up the next one while it waits for the whitelist, so strangers stand back until the team is done.
    while (bans.isBusy(server) && !turn.late) await sleep(50, undefined, { ref: false });
    if (turn.late) return;
    await whitelist.change(server, begin, came, () => bans.refuse(server, [player.uuid])).catch((error: unknown) => {
      // They could not be taken off again, so the team has to see where they came from. No wait before this: the next in line can put them on too.
      if (maker && whitelistOf(db, server).some(({ uuid }) => uuid === player.uuid))
        sessions.change(() => {
          closeRequests(db, server, [player.uuid], clock());
          logged();
          live.send({ type: "server", server: serverNow(parts, server) });
        });
      throw error;
    });
  };
  try {
    await whitelist.strangers(server, work);
  } catch (error) {
    const now = problem(player);
    // In the game's own file, which SQLite follows only every few seconds.
    if (error instanceof Refusal && error.code === "banned" && (!now || now === "listed")) return "refused";
    if (!now && !(error instanceof Refusal)) warn(error);
    return now ?? "later";
  }
  return got.answer ? { answer: got.answer } : (problem(player) ?? "later");
}
