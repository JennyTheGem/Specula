import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-27T20:30:00Z") });
  as("admin");
});
afterEach(() => void vi.useRealTimers());

const sum = (days: { playtime: number }[]) => days.reduce((all, day) => all + day.playtime, 0);

test.each([
  ["2026-12-27T20:30:00Z", "2026-12-27"],
  // Just past midnight in Berlin, and right after its clocks changed.
  ["2026-06-10T22:10:00Z", "2026-06-11"],
  ["2026-03-29T03:00:00Z", "2026-03-29"],
])("the numbers fit the lists and each other, at %s", async (now, today) => {
  vi.setSystemTime(new Date(now));
  const { api, hands } = createSample();
  for (const { id, online, whitelist, banned } of hands.servers()) {
    for (const name of [...whitelist, ...banned.map((b) => b.player)]) {
      const { played, listed, marks } = (await api.player(id, name))!;
      expect(Boolean(listed)).toBe(whitelist.includes(name));
      expect(marks!.some((m) => m.action === "ban" && !m.lifted)).toBe(banned.some((b) => b.player === name));
      for (const { lifted } of marks!) if (lifted && listed) expect(listed.at).toBeGreaterThanOrEqual(lifted.at);
      if (!played) continue;
      expect(played.days).toHaveLength(14);
      expect(played.days.at(-1)!.day).toBe(today);
      expect(new Set(played.days.map((d) => d.day)).size).toBe(14);
      expect(sum(played.days)).toBeGreaterThan(0);
      expect(sum(played.days)).toBeLessThanOrEqual(played.playtime!);
      expect(Math.max(...played.days.map((d) => d.playtime))).toBeLessThanOrEqual(DAY);
      expect(played.lastSeen === Date.now()).toBe(online.some((p) => p.name === name));
      expect(played.firstSeen).toBeLessThan(played.lastSeen);
      expect(played.playtime).toBeLessThan(Date.now() - played.firstSeen);
    }
  }
  // Thrown out by the crash.
  expect((await api.player("modded", "oxid4te"))!.played!.lastSeen).toBe(hands.servers()[2].since);
});

test("a day ends at midnight of the host, whoever plays through it has both days", async () => {
  const { api, hands } = createSample();
  // 21:30 in Berlin.
  hands.change("creative", { online: [{ name: "Nachteule", joinedAt: Date.now() }] });
  vi.setSystemTime(Date.now() + 4 * HOUR);
  const { days, playtime, visits } = (await api.player("creative", "nachteule"))!.played!;
  expect(days.slice(-3)).toEqual([
    { day: "2026-12-26", playtime: 0 },
    { day: "2026-12-27", playtime: 2.5 * HOUR },
    { day: "2026-12-28", playtime: 1.5 * HOUR },
  ]);
  expect([playtime, visits]).toEqual([4 * HOUR, 1]);
});

test("kick, ban, unban and the whitelist leave their mark, in any letter case", async () => {
  const { api } = createSample();
  const look = async () => (await api.player("survival", "mossfox"))!;
  const before = await look();
  expect(before).toMatchObject({ name: "Mossfox", discord: "mossfox", marks: [] });

  as("mira");
  await api.kick("survival", "MOSSFOX", "Back to work");
  let now = await look();
  expect(now.marks).toEqual([{ action: "kick", at: Date.now(), by: "mira", reason: "Back to work" }]);
  vi.setSystemTime(Date.now() + HOUR);
  expect(now.played).toEqual((await look()).played);

  await api.ban("survival", "mossfox", "");
  now = await look();
  expect(now.listed).toBeNull();
  expect(now.marks).toHaveLength(2);
  expect(now.marks![0]).toMatchObject({ action: "ban", by: "mira", lifted: null });
  as("admin");
  await api.unban("survival", "Mossfox");
  await api.allow("survival", "Mossfox");
  now = await look();
  expect(now.marks![0].lifted).toEqual({ at: Date.now(), by: "admin" });
  expect(now.listed).toEqual({ at: Date.now(), by: "admin" });
});

test("the reason of a kick or a ban is one line of at most 200 characters, in the history and for the one thrown out", async () => {
  const { api } = createSample();
  const log: string[] = [];
  api.connect((e) => void (e.type === "log" && log.push(...e.lines.map((l) => l.message))));
  const reasonOf = async (name: string) => (await api.player("survival", name))!.marks![0].reason;
  const long = "x".repeat(200);

  await api.kick("survival", "Mossfox", "  Back\r\nto\u0000work\u2028now\t ");
  await api.ban("survival", "Kupferkessel", `  ${long}yz  `);
  await api.ban("survival", "lena_baut", "Griefing\n/op lena_baut");
  await api.ban("survival", "TinkerTom", " \n ");
  await api.kick("survival", "Nachtfalter", `${long.slice(1)} yz`);

  expect(await Promise.all(["Mossfox", "Kupferkessel", "lena_baut", "TinkerTom", "Nachtfalter"].map(reasonOf))).toEqual(["Back to work now", long, "Griefing /op lena_baut", "", long.slice(1)]);
  expect(log.filter((l) => /^(Kicked|Banned) /.test(l))).toEqual([
    "Kicked Mossfox: Back to work now",
    `Banned Kupferkessel: ${long}`,
    "Banned lena_baut: Griefing /op lena_baut",
    "Banned TinkerTom: Banned by an operator",
    `Kicked Nachtfalter: ${long.slice(1)}`,
  ]);
});

test("someone who asked and never joined has a page, a stranger has none", async () => {
  const { api, hands } = createSample();
  expect(await api.player("survival", "haselmaus")).toEqual({ name: "Haselmaus", discord: "haselmaus", played: null, listed: null, marks: [] });
  for (const name of ["Nobody", "constructor", "__proto__", ""]) expect(await api.player("survival", name)).toBeNull();
  await api.answerRequest("survival", "r1", true);
  expect((await api.player("survival", "Haselmaus"))!.listed).toEqual({ at: Date.now(), by: "admin" });
  // On another server they are a stranger.
  expect(await api.player("creative", "Haselmaus")).toBeNull();
  hands.change("survival", { online: [{ name: "Haselmaus", joinedAt: Date.now() }] });
  expect((await api.player("survival", "Haselmaus"))!.played).toMatchObject({ visits: 1, firstSeen: Date.now(), playtime: 0 });
});

test("a name typed in another case is spelled as in the game after the first visit", async () => {
  const { api, hands } = createSample();
  await api.allow("survival", "waldkauz");
  const { online } = hands.servers()[0];
  hands.change("survival", { online: [{ name: "Waldkauz", joinedAt: Date.now() }, ...online] });
  hands.change("survival", { online });
  expect((await api.player("survival", "WALDKAUZ"))!.name).toBe("Waldkauz");
});

test("whoever asks under the name of a known player does not take over their Discord name", async () => {
  const { api } = createSample();
  await api.disallow("survival", "oxid4te");
  const sent = api.requestJoin("demo", "oxid4te", "");
  await vi.advanceTimersByTimeAsync(500);
  expect(await sent).toBe("sent");
  expect((await api.player("survival", "oxid4te"))!.discord).toBe("oxid");
  as("jonas");
  expect((await api.player("survival", "oxid4te"))!.discord).toBe("wanda.w");
});

test("a request from a link has no Discord name: a helper gets none, and the known one of that player stays", async () => {
  const { api, hands } = createSample();
  const [first, ...others] = hands.servers()[0].requests;
  await api.disallow("survival", "oxid4te");
  hands.change("survival", { requests: [{ id: "link", name: "OXID4TE", discord: null, at: Date.now() }, first, ...others] });
  expect((await api.player("survival", "oxid4te"))!.discord).toBe("oxid");
  as("jonas");
  expect(await api.player("survival", "oxid4te")).not.toHaveProperty("discord");
  await api.answerRequest("survival", "link", true);
  as("admin");
  expect(hands.servers()[0].discordNames.filter((known) => known.player.toLowerCase() === "oxid4te")).toEqual([{ player: "oxid4te", discord: "oxid" }]);
});

test("a helper gets nobody who is offline, no whitelist, bans or Discord names, and nobody without a role gets anything", async () => {
  const { api } = createSample();
  as("jonas");
  expect(Object.keys((await api.player("survival", "Mossfox"))!)).toEqual(["name", "played"]);
  // Not online: an answer would tell who was let in or banned.
  for (const name of ["oxid4te", "xX_griefer_Xx", "Birkenrinde"]) expect(await api.player("survival", name)).toBeNull();
  // The request shows the Discord name in the list too.
  expect(await api.player("survival", "Haselmaus")).toEqual({ name: "Haselmaus", discord: "haselmaus", played: null });
  await expect(api.player("creative", "Mossfox")).rejects.toThrow("No server called creative");
  as("admin");
  expect(await api.player("survival", "Birkenrinde")).toMatchObject({ played: null, discord: null });
});
