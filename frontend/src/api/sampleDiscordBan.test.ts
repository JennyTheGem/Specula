import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { bansIn, DEFAULT_SERVER_DISCORD, inviteUrl, type DiscordBot } from "./discord";
import { createSample } from "./sample";
import type { Api, Server } from "./types";

let api: Api;
let hands: ReturnType<typeof createSample>["hands"];
const FALTER = { name: "falter_n", server: "Mossfox & Friends" };
const real = () => hands.servers().find((s) => s.id === "survival")!;
const banOf = (name: string) => real().banned.find((ban) => ban.player === name);

const switchOff = () => {
  hands.saveSession("admin");
  void api.saveSettings("survival", { discord: { ban: false } });
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  ({ api, hands } = createSample());
  hands.saveSession("mira");
});
afterEach(() => {
  hands.end();
  vi.useRealTimers();
});

test("it waits for the bot, then it is done, and the log says so", async () => {
  await api.ban("survival", "Nachtfalter", "Lava", null, FALTER);
  expect(banOf("Nachtfalter")).toMatchObject({ reason: "Lava", discord: "waiting" });
  await vi.advanceTimersByTimeAsync(2000);
  expect(banOf("Nachtfalter")!.discord).toBe("done");
  hands.saveSession("admin");
  expect((await api.activity({})).entries[0]).toMatchObject({ kind: "banned", player: "Nachtfalter", discord: true });
});

test("without the tick nothing happens in Discord", async () => {
  await api.ban("survival", "Nachtfalter", "", null);
  await vi.advanceTimersByTimeAsync(2000);
  expect(banOf("Nachtfalter")).not.toHaveProperty("discord");
});

test("when the question named someone else or the bot may not any more, only the ban in the game counts", async () => {
  const outcome = async (player: string, person: typeof FALTER) => {
    await api.ban("survival", player, "", 3_600_000, person);
    await vi.advanceTimersByTimeAsync(2000);
    return banOf(player)!.discord;
  };
  expect(await outcome("TinkerTom", { ...FALTER, name: "tinker" })).toBe("failed");
  expect(await outcome("Mossfox", FALTER)).toBe("failed");
  expect(await outcome("Kupferkessel", { name: "kessel.k", server: "Creative Corner" })).toBe("failed");
  hands.allowDiscordBans();
  expect(real().discordBans).toBeNull();
  expect(await outcome("Nachtfalter", FALTER)).toBe("failed");
  hands.saveSession("admin");
  expect((await api.activity({})).entries[0]).not.toHaveProperty("discord");
});

test("an offline bot does it once it is back", async () => {
  hands.showBot("offline");
  await api.ban("survival", "Nachtfalter", "", null, FALTER);
  await vi.advanceTimersByTimeAsync(5000);
  expect(banOf("Nachtfalter")!.discord).toBe("waiting");
  hands.showBot("online");
  await vi.advanceTimersByTimeAsync(2000);
  expect(banOf("Nachtfalter")!.discord).toBe("done");
});

test.each([
  ["loses its right", () => hands.allowDiscordBans(), "failed"],
  ["leaves", () => hands.showBot("alone"), "failed"],
  ["loses its token", () => hands.showBot("none"), "failed"],
  ["stays, but the switch goes off", () => switchOff(), "done"],
] as const)("while a ban waits the bot %s", async (_, happens, then) => {
  await api.ban("survival", "Nachtfalter", "", null, FALTER);
  happens();
  await vi.advanceTimersByTimeAsync(3000);
  expect(banOf("Nachtfalter")!.discord).toBe(then);
});

test("a ban that is there already can get one in Discord, and banning again keeps it", async () => {
  await api.ban("survival", "Nachtfalter", "Lava", null);
  await api.ban("survival", "Nachtfalter", "", null, FALTER);
  await vi.advanceTimersByTimeAsync(2000);
  expect(banOf("Nachtfalter")).toMatchObject({ reason: "Lava", discord: "done" });
  await api.ban("survival", "Nachtfalter", "Again", 3_600_000);
  expect(banOf("Nachtfalter")).toMatchObject({ reason: "Again", discord: "done" });
});

test("a helper does not hear where bans count", () => {
  hands.saveSession("jonas");
  let seen: Server | undefined;
  api.connect((event) => event.type === "server" && (seen = event.server));
  hands.change("survival", { cpu: 1 });
  expect(seen).toMatchObject({ discordBans: null, banned: [] });
});

test("off at first, and only the link for it asks Discord for the right to ban", () => {
  expect(DEFAULT_SERVER_DISCORD.ban).toBe(false);
  const asks = (url: string) => BigInt(new URL(url).searchParams.get("permissions")!) & 4n;
  expect([asks(inviteUrl("42")), asks(inviteUrl("42", { guild: "9", ban: true, roles: false }))]).toEqual([0n, 4n]);
  const bot: DiscordBot = { tokenSetAt: 1, state: "online", name: "S", applicationId: "1", isPublic: false, hasAddress: true, guilds: [{ id: "9", name: "G", servers: [], mayBan: true, mayGiveRoles: false, channels: [], roles: [] }] };
  const wanted = { ...DEFAULT_SERVER_DISCORD, guild: "9", ban: true };
  expect([bansIn(bot, wanted), bansIn({ ...bot, guilds: [] }, wanted), bansIn(null, wanted), bansIn(bot, { ...wanted, ban: false })]).toEqual(["G", null, null, null]);
});
