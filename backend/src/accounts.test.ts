import { expect, test } from "vitest";
import type { ActivityLog } from "./activity.ts";
import { browser, filledApp } from "./testAccounts.ts";

const MINUTE = 60_000;

type Page = ReturnType<typeof browser>;

/** The filled app with a clock to move, what the log got, and what happens once the gate let a call in. */
async function filled(given: Parameters<typeof filledApp>[0] = {}) {
  const time = { now: Date.UTC(2026, 11, 27) };
  const lines: Parameters<ActivityLog["add"]>[] = [];
  const all = await filledApp({ clock: () => time.now, log: { add: (...line) => void lines.push(line) }, ...given });
  const late = { act: () => {} };
  all.app.addHook("preHandler", async () => late.act());
  /** A page where someone is signed in. Their sign in is not in lines. */
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    lines.length = 0;
    return page;
  };
  return { ...all, time, lines, late, as };
}
const status = async (page: Page) => (await page.send("GET", "/api/session")).json().status;
type Listed = { id: string; current: boolean; usedAt: number }[];
const sessionsOf = async (page: Page) => (await page.send("GET", "/api/sessions")).json() as Listed;

test("everyone sees where they are signed in, this one first, then the last used", async () => {
  const { as, parts, ids, time } = await filled();
  const start = time.now;
  const page = await as("mira");
  parts.sessions.change(({ open }) => {
    open(ids.mira, { address: "192.0.2.10", userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" });
    time.now += MINUTE;
    open(ids.mira, { address: "2001:db8::7", userAgent: "curl" });
    open(ids.jonas, { address: "192.0.2.99", userAgent: "" });
  });
  time.now += 30_000;
  const answer = await page.send("GET", "/api/sessions");
  const all = { id: expect.stringMatching(/^[\da-f-]{36}$/), browser: null, system: null };
  expect([answer.statusCode, answer.json()]).toEqual([200, [
    { ...all, address: "127.0.0.1", signedInAt: start, usedAt: start + 90_000, current: true },
    { ...all, address: "2001:db8::7", signedInAt: start + MINUTE, usedAt: start + MINUTE, current: false },
    { ...all, address: "192.0.2.10", browser: "Firefox", system: "Linux", signedInAt: start, usedAt: start, current: false },
  ]]);
  // One that is over is not in the list any more.
  time.now += 13 * 24 * 60 * MINUTE;
  await sessionsOf(page);
  time.now += 24 * 60 * MINUTE;
  expect((await sessionsOf(page)).map(({ current }) => current)).toEqual([true]);
});

test("one of the own sessions ends at once, this one and those of others do not", async () => {
  const { as, app, parts, ids, lines } = await filled();
  const [page, phone, stranger] = [await as("mira"), await as("mira"), await as("jonas")];
  const copy = browser(app, new Map(phone.cookies));
  const heard: string[][] = [];
  parts.sessions.onEnd((gone) => heard.push(gone));
  const [own, other] = await sessionsOf(page);
  const [theirs] = await sessionsOf(stranger);
  for (const id of [theirs.id, "nothing", "__proto__", "%00", "'%20OR%201=1"]) expect([id, ...(await page.call("DELETE", `/api/sessions/${id}`))]).toEqual([id, 404, { error: "unknown" }]);
  expect(await page.call("DELETE", `/api/sessions/${own.id}`)).toEqual([400, { error: "invalid" }]);
  expect([heard, lines]).toEqual([[], []]);
  expect(await page.call("DELETE", `/api/sessions/${other.id}`)).toEqual([204, ""]);
  expect(heard).toEqual([[other.id]]);
  expect(await Promise.all([page, copy, stranger].map(status))).toEqual(["signedIn", "signedOut", "signedIn"]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.mira, name: "mira" }), { kind: "sessionEnded", browser: null, system: null }]]);
  expect(await page.call("DELETE", `/api/sessions/${other.id}`)).toEqual([404, { error: "unknown" }]);
  expect(lines).toHaveLength(1);
});

test("all others end in one step, and without any nothing is in the log", async () => {
  const { as, lines } = await filled();
  const [one, two, stranger, page] = [await as("mira"), await as("mira"), await as("jonas"), await as("mira")];
  expect(await page.call("DELETE", "/api/sessions")).toEqual([204, ""]);
  expect(await Promise.all([one, two, stranger, page].map(status))).toEqual(["signedOut", "signedOut", "signedIn", "signedIn"]);
  expect(lines.map(([by, deed]) => [typeof by === "object" && by.name, deed])).toEqual([["mira", { kind: "otherSessionsEnded" }]]);
  expect(await page.call("DELETE", "/api/sessions")).toEqual([204, ""]);
  expect([lines.length, await status(page)]).toEqual([1, "signedIn"]);
  expect(await one.call("DELETE", "/api/sessions")).toEqual([401, { error: "signedOut" }]);
});

test("a session that ends while its call is on the way changes nothing", async () => {
  const { as, parts, ids, late, lines } = await filled();
  for (const url of ["/api/sessions", "/api/sessions/other"]) {
    const page = await as("mira");
    await as("mira");
    const [own, other] = await sessionsOf(page);
    late.act = () => parts.sessions.change(({ end }) => end({ id: own.id }));
    expect(await page.call("DELETE", url.replace("other", other.id))).toEqual([401, { error: "signedOut" }]);
    late.act = () => {};
    expect([parts.sessions.list(ids.mira).some(({ id }) => id === other.id), lines]).toEqual([true, []]);
  }
});
