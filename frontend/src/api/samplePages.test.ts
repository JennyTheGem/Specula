import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEFAULT_JOIN_PAGE } from "./joinPage";
import { DEFAULT_MAP_PAGE } from "./mapPage";
import type { Media } from "./pageLook";
import { createSample } from "./sample";
import { SAMPLE_ICON } from "./sampleIcon";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { createSampleDev } from "./sampleDev";
import { DEFAULT_STATUS_PAGE, type StatusPage } from "./statusPage";
import { own } from "./testOwn";
import type { SettingsChanges } from "./types";

const PNG = "\x89PNG\r\n\x1a\n";
const file = (name = "sky.png") => new File([Uint8Array.from(PNG, (c) => c.charCodeAt(0))], name);
const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const settle = async <T,>(work: Promise<T>) => {
  const result = work.catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(1000);
  return result;
};
const all = (on: boolean) => ({ players: on, since: on, address: on, version: on, names: on, uptime: on, map: on, join: on, report: on });

const revoked: string[] = [];
let made = 0;
beforeEach(() => {
  vi.useFakeTimers();
  as("admin");
  revoked.length = made = 0;
  URL.createObjectURL = () => `blob:${++made}`;
  URL.revokeObjectURL = (url) => void revoked.push(url);
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

function setup() {
  const { api, hands } = createSample();
  const save = (id: string, changes: SettingsChanges) => settle(api.saveSettings(id, changes));
  const upload = async (page: "join" | "status", name?: string) => (await settle(api.uploadBackground("survival", page, file(name)))) as Media;
  return { api, hands, save, upload };
}

test("strangers only get what is switched on, and names, map and Discord start off", async () => {
  const { api, hands, save } = setup();
  const keys = async () => {
    as("");
    const answer = Object.keys((await api.status("survival"))!).sort();
    as("admin");
    return answer;
  };
  expect(await keys()).toEqual(["accent", "address", "icon", "look", "name", "online", "players", "since", "texts", "uptime", "version"]);
  await save("survival", { status: { parts: all(false), discord: "https://discord.gg/abc" } });
  expect(await keys()).toEqual(["accent", "icon", "look", "name", "online", "texts"]);
  await save("survival", { general: { accent: "#ff8800" }, status: { parts: all(true) } });
  expect(await api.status("survival")).toMatchObject({ accent: "#ff8800", join: { discord: "https://discord.gg/abc" } });
  expect((await api.status("survival"))!.names).toContain("Mossfox");
  // Strangers do not learn that it crashed, or when.
  hands.change("survival", { state: "crashed", since: 5 });
  const down = (await api.status("survival"))!;
  expect(down.online).toBe(false);
  for (const part of ["since", "players"]) expect(down).not.toHaveProperty(part);
  expect(down.names).toEqual([]);
});

test("the uptime is only lengths per day: no reason, no crash, no time, and maintenance hides what happened in it", async () => {
  const { api, hands, save } = setup();
  await save("survival", { status: { parts: { ...all(false), uptime: true } } });
  // So that it stays down.
  await api.setRestartAfterCrash("survival", false);
  as("");
  const uptime = async () => (await api.status("survival"))!.uptime!;
  const before = (await uptime()).at(-1)!;
  // A crash and a stop somebody chose are the same thing.
  const after = async (state: "crashed" | "offline") => {
    hands.change("survival", { state, since: Date.now() });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    hands.change("survival", { state: "online", since: Date.now() });
    return (await uptime()).at(-1)!;
  };
  const crashed = await after("crashed");
  const stopped = await after("offline");
  expect([crashed.off - before.off, stopped.off - crashed.off]).toEqual([10, 10]);
  for (const day of await uptime()) {
    expect(Object.keys(day).sort()).toEqual(["day", "maintenance", "off", "on"]);
    expect(day.day).toMatch(/^\d{4}-\d\d-\d\d$/);
  }
  expect(JSON.stringify(await api.status("survival"))).not.toMatch(/crash|stopp|reason|"(at|from|to|since)"/i);
  hands.change("survival", { maintenance: { since: Date.now(), always: { operators: true, admins: true } } });
  await after("crashed");
  hands.change("survival", { maintenance: null });
  expect((await uptime()).at(-1)).toMatchObject({ off: stopped.off, maintenance: 10 });
  as("admin");
  await save("survival", { status: { parts: all(false) } });
  as("");
  expect(await api.status("survival")).not.toHaveProperty("uptime");
});

test("a status page saved before the uptime was there, with its form in the middle, still loads and saves", async () => {
  const { api, hands, save } = setup();
  const { uptime: _, ...parts } = all(false);
  const old = { ...DEFAULT_STATUS_PAGE, public: true, look: { form: "center", background: null }, parts } as unknown as StatusPage;
  hands.setPages("survival", { status: old });
  expect(await api.status("survival")).toMatchObject({ look: { form: "center" }, uptime: expect.any(Array) });
  expect((await api.settings("survival")).status.parts).toEqual({ ...parts, uptime: true });
  expect(await save("survival", { status: { discord: "https://discord.gg/abc" } })).toMatchObject({ status: { discord: "https://discord.gg/abc", parts: { uptime: true, names: false } } });
});

test("a page that is off and a server that is not there give the same answer, also to an admin", async () => {
  const { api } = setup();
  for (const id of ["creative", "no-such-server", "constructor"]) expect(await api.status(id)).toBeNull();
});

test("nothing wrong is saved, and nothing beside it", async () => {
  const { api, save } = setup();
  const text = (heading: string) => ({ ...DEFAULT_STATUS_PAGE.texts, de: { heading, intro: "" } });
  const wrong: { [Key in keyof StatusPage]?: unknown }[] = [
    { look: { form: "side", background: { url: "https://example.org/a.png", kind: "image", name: "a.png" } } },
    { look: { form: "top", background: null } },
    { discord: "https://discord.gg.example.org/abc" },
    { discord: "javascript:alert(1)//https://discord.gg/abc" },
    { discord: null },
    { texts: text("x".repeat(61)) },
    { public: "yes" },
    { parts: { ...all(true), names: undefined } },
  ];
  for (const patch of wrong) expect(await save("creative", { general: { name: "Other" }, status: { public: true, ...patch } as Partial<StatusPage> }), JSON.stringify(patch)).toBeInstanceOf(Error);
  expect(await api.status("creative")).toBeNull();
  expect((await api.settings("creative")).general.name).toBe("Creative");
  as("mira");
  expect(await save("creative", { status: { public: true } })).toBeInstanceOf(Error);
});

test("each page has its own file: saving one leaves the other's alone, and strangers do not get its name", async () => {
  const { api, save, upload } = setup();
  const status = await upload("status", "our school trip.png");
  const join = await upload("join");
  expect(await save("survival", { status: { look: { form: "side", background: join } } })).toBeInstanceOf(Error);
  await save("survival", { join: { ...DEFAULT_JOIN_PAGE, look: { form: "side", background: join } } });
  expect(revoked).toEqual([]);
  await save("survival", { status: { look: { form: "center", background: status } } });
  expect(revoked).toEqual([]);
  const answer = await api.status("survival");
  expect(answer!.look).toEqual({ form: "center", background: { ...status, name: "background.png" } });
  await save("survival", { status: { look: { form: "center", background: null } } });
  expect(revoked).toEqual([status.url]);
  expect((await settle(api.uploadBackground("survival", "constructor" as "join", file()))) as unknown).toBeInstanceOf(Error);
});

test("a server that is removed and a new setup leave no page and no file", async () => {
  const { api, hands, save, upload } = setup();
  const background = await upload("status");
  await save("survival", { status: { look: { form: "side", background } }, map: { public: true } });
  hands.change("survival", { state: "offline" });
  await settle(own(api).confirmPassword("long enough"));
  await api.removeServer("survival");
  expect(revoked).toEqual([background.url]);
  hands.saveSession(null);
  hands.setup.send(SAMPLE_SETUP_CODE);
  await settle(api.finishSetup({ user: "admin", password: "long enough", discordToken: "", eula: true, server: { name: "Survival", type: "Fabric", version: "26.4.1", memory: 2 } }));
  expect(hands.servers()[0].id).toBe("survival");
  expect(await api.status("survival")).toBeNull();
  expect(await api.settings("survival")).toMatchObject({ status: DEFAULT_STATUS_PAGE, map: DEFAULT_MAP_PAGE });
});

test("the map is for people who can see the server, until it is public", async () => {
  const { api, save } = setup();
  as("jonas");
  expect(await api.map("survival")).toEqual({ name: "Survival", accent: null, icon: SAMPLE_ICON, map: "/sample-map.html?survival&players" });
  // jonas has no role there, so for him it is like a server that does not exist.
  for (const id of ["creative", "no-such-server"]) expect(await api.map(id)).toBeNull();
  as("");
  expect(await api.map("survival")).toBeNull();
  as("admin");
  expect(await api.map("no-such-server")).toBeNull();
  await save("survival", { map: { public: true } });
  as("");
  expect(await api.map("survival")).toEqual({ name: "Survival", accent: null, icon: SAMPLE_ICON, map: "/sample-map.html?survival" });
});

test("strangers see players on a map only when that is switched on, on both pages", async () => {
  const { api, save } = setup();
  expect(await api.status("survival")).not.toHaveProperty("mapPage");
  await save("survival", { map: { public: true } });
  // The link to the map is one switch, the map on the status page another.
  expect(await api.status("survival")).toMatchObject({ mapPage: true });
  expect(await api.status("survival")).not.toHaveProperty("map");
  await save("survival", { status: { parts: all(true) } });
  as("");
  expect((await api.status("survival"))!.map).toBe("/sample-map.html?survival");
  as("admin");
  await save("survival", { map: { players: true } });
  as("");
  expect((await api.status("survival"))!.map).toContain("players");
  expect((await api.map("survival"))!.map).toContain("players");
});

test("only admins save the map page, and only real switches", async () => {
  const { save } = setup();
  for (const map of [{ public: "yes" }, { players: null }]) expect(await save("survival", { map: map as never })).toBeInstanceOf(Error);
  as("mira");
  expect(await save("survival", { map: { public: true } })).toBeInstanceOf(Error);
});

test("each dev button shows the state it names", async () => {
  const { api, dev } = createSampleDev();
  const status = (kind: "status" | "statusFull" | "statusOff") => {
    expect(dev.publicPage(kind, "creative")).toBe("/status/creative");
    return api.status("creative");
  };
  expect(await status("status")).not.toHaveProperty("join");
  expect(await status("statusFull")).toMatchObject({ map: null, mapPage: true, join: { discord: "https://discord.gg/example" } });
  expect(await status("statusOff")).toBeNull();

  const map = (kind: "map" | "mapNoPlayers" | "mapPrivate") => {
    expect(dev.publicPage(kind, "survival")).toBe("/map/survival");
    dev.lookAs("signedOut");
    return api.map("survival");
  };
  expect((await map("map"))!.map).toContain("players");
  expect((await map("mapNoPlayers"))!.map).not.toContain("players");
  expect(await map("mapPrivate")).toBeNull();
});
