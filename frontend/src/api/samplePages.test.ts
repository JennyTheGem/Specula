import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEFAULT_JOIN_PAGE } from "./joinPage";
import type { Media } from "./pageLook";
import { createSample } from "./sample";
import { createSampleDev } from "./sampleDev";
import { DEFAULT_STATUS_PAGE, type StatusPage } from "./statusPage";
import type { SettingsChanges } from "./types";

const PNG = "\x89PNG\r\n\x1a\n";
const file = (name = "sky.png") => new File([Uint8Array.from(PNG, (c) => c.charCodeAt(0))], name);
const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const settle = async <T,>(work: Promise<T>) => {
  const result = work.catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(1000);
  return result;
};
const all = (on: boolean) => ({ players: on, since: on, address: on, version: on, names: on, map: on, join: on });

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
  expect(await keys()).toEqual(["accent", "address", "look", "name", "online", "players", "since", "texts", "version"]);
  await save("survival", { status: { parts: all(false), discord: "https://discord.gg/abc" } });
  expect(await keys()).toEqual(["accent", "look", "name", "online", "texts"]);
  await save("survival", { general: { accent: "#ff8800" }, status: { parts: all(true) } });
  expect(await api.status("survival")).toMatchObject({ accent: "#ff8800", join: { discord: "https://discord.gg/abc" } });
  expect((await api.status("survival"))!.names).toContain("Mossfox");
  // Strangers do not learn that it crashed, or when.
  hands.change("survival", { state: "crashed", since: 5 });
  const down = (await api.status("survival"))!;
  expect(down.online).toBe(false);
  for (const part of ["since", "names", "players"]) expect(down).not.toHaveProperty(part);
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
  await save("survival", { status: { look: { form: "side", background } } });
  hands.change("survival", { state: "offline" });
  await api.removeServer("survival");
  expect(revoked).toEqual([background.url]);
  hands.saveSession(null);
  await settle(api.finishSetup({ user: "admin", password: "", discordToken: "", server: { name: "Survival", type: "Fabric", version: "26.4.1", memory: 2 } }));
  expect(hands.servers()[0].id).toBe("survival");
  expect(await api.status("survival")).toBeNull();
  expect((await api.settings("survival")).status).toEqual(DEFAULT_STATUS_PAGE);
});

test("each dev button shows the state it names", async () => {
  const { api, dev } = createSampleDev();
  const status = (kind: "status" | "statusFull" | "statusOff") => {
    expect(dev.publicPage(kind, "creative")).toBe("/status/creative");
    return api.status("creative");
  };
  expect(await status("status")).not.toHaveProperty("join");
  expect(await status("statusFull")).toMatchObject({ map: null, join: { discord: "https://discord.gg/example" } });
  expect(await status("statusOff")).toBeNull();
});
