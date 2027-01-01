// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { instant, playerKey, run } from "./actions";
import { ConfirmError, dev, type Server } from "./api";
import { getToasts, toast } from "./components/beyond/primitives/toast/toastQueue";
import i18n from "./i18n";
import { samePlayer } from "./playerName";
import { applyEvent, startSession, useStore } from "./store";
import { useSure } from "./sure";

type Settle = { resolve: () => void; reject: (error?: Error) => void };
const shown = () => useStore.getState().servers[0];
const flush = () => vi.advanceTimersByTimeAsync(0);
const said = () => getToasts().map(({ message }) => message);
/** What the backend tells. */
const tell = (patch: Partial<Server>) => applyEvent({ type: "server", server: { ...useStore.getState().real[0], ...patch } });

/** Calls that are answered by hand, in the order they were sent. */
let sent: (Settle & { what: string })[] = [];
const send = (what: string) => () => new Promise<void>((resolve, reject) => sent.push({ what, resolve, reject: (error = new Error("no")) => reject(error) }));

const allow = (name: string) =>
  instant("one", {
    key: playerKey(name),
    apply: ({ whitelist }) => (whitelist.some((other) => samePlayer(other, name)) ? null : { whitelist: [name, ...whitelist] }),
    send: send(`allow ${name}`),
    done: `${name} is on`,
    failed: `${name} was not added`,
  });
const disallow = (name: string) =>
  instant("one", {
    key: playerKey(name),
    apply: ({ whitelist }) => (whitelist.some((other) => samePlayer(other, name)) ? { whitelist: whitelist.filter((other) => !samePlayer(other, name)) } : null),
    send: send(`disallow ${name}`),
    done: `${name} is off`,
    failed: `${name} was not removed`,
  });
const accept = (id: string) =>
  instant("one", {
    key: playerKey(id),
    apply: ({ requests, whitelist }) => (requests.some((r) => r.id === id) ? { requests: requests.filter((r) => r.id !== id), whitelist: [id, ...whitelist] } : null),
    send: send(`accept ${id}`),
    done: `${id} can join`,
    failed: `${id} was not accepted`,
    gone: `${id} has an answer`,
  });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", () => 0);
  await i18n.changeLanguage("en");
  sent = [];
  toast.clear();
  dev!.reset();
  startSession(dev!.lookAs("admin"));
  const [server] = dev!.servers();
  applyEvent({ type: "server", server: { ...server, id: "one", whitelist: ["Ada", "Ben", "Cleo"], requests: ["Rae", "Sol", "Tim"].map((name) => ({ id: name, name, discord: name, at: 1 })) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("it shows at once, the message comes with the answer, a failure puts it back in its place", async () => {
  void disallow("Ben");
  expect(shown().whitelist).toEqual(["Ada", "Cleo"]);
  await flush();
  expect(said()).toEqual([]);
  // Something else happens meanwhile: the old list does not come back.
  tell({ cpu: 3 });
  expect(shown()).toMatchObject({ cpu: 3, whitelist: ["Ada", "Cleo"] });
  sent[0].reject();
  await flush();
  expect(shown().whitelist).toEqual(["Ada", "Ben", "Cleo"]);
  expect(said()).toEqual(["Ben was not removed"]);
  const [failed] = getToasts();
  expect(failed.actionLabel).toBe("Try again");
  failed.action!();
  expect(shown().whitelist).toEqual(["Ada", "Cleo"]);
});

test("the answer may come before its event or after it, it never flashes back", async () => {
  void allow("Dora");
  await flush();
  sent[0].resolve();
  await flush();
  expect(said()).toEqual(["Dora is on"]);
  expect(shown().whitelist[0]).toBe("Dora");
  tell({ cpu: 4 });
  expect(shown().whitelist[0]).toBe("Dora");
  tell({ whitelist: ["Dora", "Ada", "Ben", "Cleo"] });
  expect(useStore.getState().waiting).toEqual([]);

  void allow("Finn");
  await flush();
  tell({ whitelist: ["Finn", "Dora"] });
  expect(useStore.getState().waiting).toEqual([]);
  // Someone else takes him off again before the answer is here.
  tell({ whitelist: ["Dora"] });
  expect(shown().whitelist).toEqual(["Dora"]);
  sent[1].resolve();
  await flush();
  expect(shown().whitelist).toEqual(["Dora"]);
});

test("a change the backend never tells about is let go after a while", async () => {
  void allow("Dora");
  await flush();
  sent[0].resolve();
  await vi.advanceTimersByTimeAsync(4900);
  expect(shown().whitelist[0]).toBe("Dora");
  await vi.advanceTimersByTimeAsync(200);
  expect(shown().whitelist).toEqual(["Ada", "Ben", "Cleo"]);
});

test("two changes to one player: sent one after the other, the last one shows all the way", async () => {
  void allow("Dora");
  void disallow("dora");
  expect(shown().whitelist).toEqual(["Ada", "Ben", "Cleo"]);
  await flush();
  expect(sent.map(({ what }) => what)).toEqual(["allow Dora"]);
  tell({ whitelist: ["Dora", "Ada", "Ben", "Cleo"] });
  expect(shown().whitelist).toEqual(["Ada", "Ben", "Cleo"]);
  sent[0].resolve();
  await flush();
  expect(sent.map(({ what }) => what)).toEqual(["allow Dora", "disallow dora"]);
  sent[1].resolve();
  await flush();
  expect(shown().whitelist).toEqual(["Ada", "Ben", "Cleo"]);
  tell({ whitelist: ["Ada", "Ben", "Cleo"] });
  expect(useStore.getState().waiting).toEqual([]);
});

test("removed and added again at once: when both fail the player is back in the old place", async () => {
  void disallow("Ben");
  void allow("Ben");
  expect(shown().whitelist).toEqual(["Ben", "Ada", "Cleo"]);
  await flush();
  sent[0].reject();
  await flush();
  expect(shown().whitelist).toEqual(["Ada", "Ben", "Cleo"]);
});

test("a newer message about the same thing takes the place of the old one", async () => {
  void allow("Dora");
  void allow("Finn");
  await flush();
  sent[0].reject();
  sent[1].reject();
  await flush();
  expect(said()).toEqual(["Finn was not added", "Dora was not added"]);
  // Done again by hand: the message with the old Try again goes.
  void allow("Dora");
  expect(said()).toEqual(["Finn was not added"]);
  await flush();
  sent[2].resolve();
  await flush();
  expect(said()).toEqual(["Dora is on", "Finn was not added"]);
});

test("different players do not wait for each other, and answers in another order change nothing", async () => {
  void accept("Rae");
  void accept("Sol");
  await flush();
  expect(sent).toHaveLength(2);
  expect(shown().requests.map((r) => r.id)).toEqual(["Tim"]);
  sent[1].resolve();
  await flush();
  expect(shown().requests.map((r) => r.id)).toEqual(["Tim"]);
  sent[0].reject();
  await flush();
  expect(shown().requests.map((r) => r.id)).toEqual(["Rae", "Tim"]);
  expect(shown().whitelist).toEqual(["Sol", "Ada", "Ben", "Cleo"]);
});

test("accepted, then taken off the list: a failed accept brings the request back", async () => {
  void accept("Rae");
  void disallow("Rae");
  expect([shown().requests.length, shown().whitelist.length]).toEqual([2, 3]);
  await flush();
  sent[0].reject();
  await flush();
  expect([shown().requests.length, shown().whitelist.length]).toEqual([3, 3]);
  expect(said()).toEqual(["Rae was not accepted"]);
});

test("someone else was faster: the row stays away and it says so", async () => {
  const mine = accept("Rae");
  await flush();
  tell({ requests: shown().requests.slice(0) });
  sent[0].reject();
  await flush();
  expect(await mine).toBe(false);
  expect(said()).toEqual(["Rae has an answer"]);
  expect(shown().requests.map((r) => r.id)).toEqual(["Sol", "Tim"]);
});

test("only the answer was lost: it worked", async () => {
  void allow("Dora");
  await flush();
  tell({ whitelist: ["Dora"] });
  sent[0].reject();
  await flush();
  expect(said()).toEqual(["Dora is on"]);
});

test("the server goes away, or the person signs out, while it waits", async () => {
  void allow("Dora");
  await flush();
  applyEvent({ type: "removed", serverId: "one" });
  expect([useStore.getState().servers, useStore.getState().waiting]).toEqual([[], []]);
  sent[0].reject();
  await flush();
  expect(said()).toEqual(["Dora was not added"]);

  toast.clear();
  applyEvent({ type: "server", server: { ...dev!.servers()[0], id: "one" } });
  void allow("Finn");
  void run("one/power", "stop", send("stop"), { failed: "no stop" });
  await flush();
  startSession(dev!.lookAs("helper"));
  expect([useStore.getState().waiting, useStore.getState().running]).toEqual([[], {}]);
  sent.at(-1)!.reject();
  sent.at(-2)!.reject();
  await flush();
  expect(said()).toEqual([]);
});

test("signed out with a second change waiting for its turn: the next person does not send it", async () => {
  void allow("Dora");
  void disallow("Dora");
  await flush();
  startSession(dev!.lookAs("moderator"));
  sent[0].resolve();
  await flush();
  expect(sent.map(({ what }) => what)).toEqual(["allow Dora"]);
  expect(said()).toEqual([]);
});

test("the right is taken away, which ends the session, while it waits", async () => {
  void disallow("Ben");
  await flush();
  applyEvent({ type: "ended" });
  expect([useStore.getState().ended, useStore.getState().waiting]).toEqual([true, []]);
  sent[0].reject();
  await flush();
  expect(said()).toEqual([]);
});

test("the password question in the middle: it keeps showing, a no takes it off without a word", async () => {
  void disallow("Ben");
  await flush();
  sent[0].reject(new ConfirmError());
  await flush();
  expect(useSure.getState().open).toBe(true);
  expect(shown().whitelist).toEqual(["Ada", "Cleo"]);
  useSure.getState().asked!.answer(false);
  await flush();
  expect([shown().whitelist, said()]).toEqual([["Ada", "Ben", "Cleo"], []]);

  void disallow("Ben");
  await flush();
  sent[1].reject(new ConfirmError());
  await flush();
  useSure.getState().asked!.answer(true);
  await flush();
  sent[2].resolve();
  await flush();
  expect([shown().whitelist, said()]).toEqual([["Ada", "Cleo"], ["Ben is off"]]);
});

test("what runs says so until the answer, a second press does nothing", async () => {
  const running = () => useStore.getState().running["one/power"];
  const first = run("one/power", "stop", send("stop"), { done: "Stopped" });
  expect(running()).toEqual({ act: "stop", late: false });
  expect(await run("one/power", "restart", send("restart"))).toBe(false);
  await vi.advanceTimersByTimeAsync(160);
  expect(running()).toEqual({ act: "stop", late: true });
  expect([sent.length, said()]).toEqual([1, []]);
  sent[0].resolve();
  expect(await first).toBe(true);
  expect([running(), said()]).toEqual([undefined, ["Stopped"]]);
});
