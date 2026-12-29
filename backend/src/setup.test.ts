import { availableParallelism, totalmem } from "node:os";
import { afterEach, expect, test, vi } from "vitest";
import { SETUP_LETTERS } from "../../shared/setupCode.ts";
import { buildApp } from "./app.ts";
import { MOST_SLOW, startSetup } from "./setup.ts";
import { browser, filledApp } from "./testAccounts.ts";
import { testParts } from "./testParts.ts";

afterEach(() => vi.useRealTimers());

const DAY = 86_400_000;
const WRONG = "AAAA-AAAA";
const NO = [403, { error: "forbidden" }];

const turn = () => new Promise((resolve) => setImmediate(resolve));
/** Until everything that waits for no pause is done. expect.poll would move the fake time on. */
const rest = async () => {
  for (let i = 0; i < 100; i++) await turn();
};
/** Lets the pauses pass until the answer is there. Needs the fake setTimeout. */
async function skipPause<T>(answer: Promise<T>) {
  let done = false;
  void answer.then(() => (done = true));
  while (!done) {
    vi.advanceTimersByTime(1000);
    await turn();
  }
  return answer;
}

/** A fresh install that waits for its code. at turns both clocks, from: where the calls come from. */
function fresh() {
  let time = 1_800_000_000_000;
  const parts = testParts({ clock: () => time, steady: () => time, config: { trustedProxy: "127.0.0.1" } });
  const app = buildApp(parts);
  const code = startSetup(parts)!;
  const send = async (typed: string, from = "192.0.2.1", cookies = new Map<string, string>()) => {
    const answer = await app.inject({
      method: "POST",
      url: "/api/setup/code",
      headers: { host: "localhost", origin: "http://localhost", "x-specula": "1", "x-forwarded-for": from, cookie: [...cookies].map((pair) => pair.join("=")).join("; ") },
      payload: { code: typed },
    });
    for (const { name, value } of answer.cookies) cookies.set(name, value);
    return answer;
  };
  /** The answer without the wait for it. */
  const type = async (...what: Parameters<typeof send>) => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const { body } = await skipPause(send(...what));
    vi.useRealTimers();
    return JSON.parse(body);
  };
  return { parts, app, code, send, type, pass: (ms: number) => (time += ms), open: () => browser(app) };
}

test("the code has eight characters that nobody confuses, and each start makes a new one", () => {
  const { parts, code } = fresh();
  const codes = [code, ...Array.from({ length: 300 }, () => startSetup(parts)!)];
  for (const each of codes) expect(each).toMatch(new RegExp(`^[${SETUP_LETTERS}]{4}-[${SETUP_LETTERS}]{4}$`));
  expect(new Set(codes).size).toBe(codes.length);
  expect(new Set(codes.join("").replaceAll("-", "")).size).toBe(SETUP_LETTERS.length);
  expect(SETUP_LETTERS).not.toMatch(/[IO01]/);
  expect(parts.db.prepare("SELECT count(*) FROM setupCode").pluck().get()).toBe(1);
});

test("the right code counts in any spelling, and the cookie it gives is stored only as a hash", async () => {
  const { parts, code, type, send, open } = fresh();
  const page = open();
  expect(await page.call("GET", "/api/setup")).toEqual([200, { accepted: false, waitFor: 0 }]);
  const answer = await send(` ${code.toLowerCase().replace("-", " - ")} `, undefined, page.cookies);
  expect([answer.statusCode, answer.json()]).toEqual([200, { accepted: true, waitFor: 0 }]);
  expect(answer.headers["set-cookie"]).toMatch(/^specula-setup=[\w-]{43}; Max-Age=86400; Path=\/; HttpOnly; SameSite=Strict$/);
  expect(await page.call("GET", "/api/setup")).toEqual([200, { accepted: true, waitFor: 0 }]);
  // Whoever is in stays in, whatever they type.
  expect(await type(WRONG, undefined, page.cookies)).toEqual({ accepted: true, waitFor: 0 });
  // It works for a second browser too.
  expect(await type(code)).toEqual({ accepted: true, waitFor: 0 });
  const stored = parts.db.prepare("SELECT hash FROM setupCode UNION ALL SELECT tokenHash FROM setupBrowsers").pluck().all() as Buffer[];
  expect(stored.map((hash) => hash.length)).toEqual([32, 32, 32]);
  for (const hash of stored) {
    page.cookies.set("specula-setup", hash.toString("base64url"));
    expect(await page.call("GET", "/api/setup")).toEqual([200, { accepted: false, waitFor: 0 }]);
  }
});

test("a restart ends the old code, and the accepted browser stays accepted for a day", async () => {
  const { parts, code, type, send, pass, open } = fresh();
  const page = open();
  await send(code, undefined, page.cookies);
  const next = startSetup(parts)!;
  const again = browser(buildApp(parts), page.cookies);
  const accepted = async () => (await again.call("GET", "/api/setup"))[1];
  expect(await type(code)).toEqual({ accepted: false, waitFor: 0 });
  expect(await type(next)).toEqual({ accepted: true, waitFor: 0 });
  pass(DAY - 1);
  expect(await accepted()).toEqual({ accepted: true, waitFor: 0 });
  pass(1);
  expect(await accepted()).toEqual({ accepted: false, waitFor: 0 });
  pass(-3 * DAY);
  expect(await accepted()).toEqual({ accepted: false, waitFor: 0 });
});

test("five wrong codes make only their own address wait, then not even the right one counts", async () => {
  const { code, type, pass } = fresh();
  const home = "2001:db8:1:1::1";
  for (let i = 0; i < 4; i++) expect(await type(WRONG, home)).toEqual({ accepted: false, waitFor: 0 });
  // The same home, another address of it.
  expect(await type("", "2001:db8:1:1::2")).toEqual({ accepted: false, waitFor: 60_000 });
  pass(59_000);
  expect(await type(code, home)).toEqual({ accepted: false, waitFor: 1000 });
  expect(await type(code, "2001:db8:1:2::1")).toEqual({ accepted: true, waitFor: 0 });
  pass(1000);
  expect(await type(WRONG, home)).toEqual({ accepted: false, waitFor: 0 });
  expect(await type(code, home)).toEqual({ accepted: true, waitFor: 0 });
});

test("many at once are counted before the pause, and only so many are held open", async () => {
  const { code, send } = fresh();
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let answered = 0;
  const count = <T>(answer: Promise<T>) => (void answer.then(() => answered++), answer);
  // Five are tries, the rest hears at once that it waits.
  const same = Array.from({ length: 20 }, () => count(send(WRONG)));
  await rest();
  expect(answered).toBe(15);
  const others = Array.from({ length: MOST_SLOW }, (_, i) => count(send(WRONG, `198.51.100.${i}`)));
  await rest();
  expect(answered).toBe(20);
  // Full of strangers, the owner still gets in at once.
  expect((await send(code, "203.0.113.1")).json()).toEqual({ accepted: true, waitFor: 0 });
  vi.advanceTimersByTime(999);
  await rest();
  expect(answered).toBe(20);
  vi.advanceTimersByTime(1);
  await Promise.all([...same, ...others]);
  expect(answered).toBe(20 + MOST_SLOW);
});

test("the setup hears about the machine only after the code, in whole GB that are really there", async () => {
  const { code, send, open } = fresh();
  const page = open();
  expect(await page.call("GET", "/api/setup/info")).toEqual(NO);
  await send(code, undefined, page.cookies);
  const [status, info] = await page.call("GET", "/api/setup/info");
  expect([status, info]).toEqual([200, { hostMemory: expect.any(Number), hostCores: availableParallelism(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, types: ["Fabric", "NeoForge", "Forge", "Vanilla"], versions: ["26.4.1", "1.21.11", "1.20.1"] }]);
  const { hostMemory } = info as { hostMemory: number };
  expect(Number.isInteger(hostMemory) && hostMemory * 2 ** 30 <= totalmem() && (hostMemory + 1) * 2 ** 30 > totalmem()).toBe(true);
});

test("with an owner no code is made, what is left of the setup goes, and all of it is refused", async () => {
  const { parts, open } = await filledApp();
  parts.db.exec("INSERT INTO setupCode VALUES (1, zeroblob(32)); INSERT INTO setupBrowsers VALUES (zeroblob(32), 0)");
  expect(startSetup(parts)).toBeNull();
  expect(parts.db.prepare("SELECT (SELECT count(*) FROM setupCode) + (SELECT count(*) FROM setupBrowsers)").pluck().get()).toBe(0);
  const page = open();
  await page.signIn("olivia");
  expect(await page.call("GET", "/api/setup")).toEqual(NO);
  // An admin's form for a new server needs it too.
  expect((await page.send("GET", "/api/setup/info")).statusCode).toBe(200);
  expect(await page.call("POST", "/api/setup/code", { code: WRONG })).toEqual(NO);
});

test("a wrong code whose pause ends after someone finished the setup is refused as well", async () => {
  const { parts, send } = fresh();
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const late = send(WRONG);
  await rest();
  parts.db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a')");
  const { statusCode, body } = await skipPause(late);
  expect([statusCode, JSON.parse(body)]).toEqual(NO);
});

test("only one short text is taken as a code", async () => {
  const { open } = fresh();
  for (const body of [{}, { code: 1 }, { code: ["A"] }, { code: "A".repeat(1001) }, { code: WRONG, accepted: true }, '{"code":"A","__proto__":{}}']) expect(await open().call("POST", "/api/setup/code", body), JSON.stringify(body)).toEqual([400, { error: "invalid" }]);
});
