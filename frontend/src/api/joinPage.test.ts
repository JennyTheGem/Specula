import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEFAULT_JOIN_PAGE, fillText, JOIN_TEXTS, ownText, readJoinPage, tidyNote, type JoinPage } from "./joinPage";
import { MEDIA_MB, mediaKind, type Media } from "./pageLook";
import { createSample, createSampleApi } from "./sample";
import { createSampleDev } from "./sampleDev";

const PNG = "\x89PNG\r\n\x1a\n";
const file = (head: string, name = "sky.png") => new File([Uint8Array.from(head, (c) => c.charCodeAt(0))], name);
const settle = async <T,>(work: Promise<T>) => {
  const result = work.catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(1000);
  return result;
};
const withText = (text: Partial<JoinPage["texts"]["en"]>): JoinPage => ({ ...DEFAULT_JOIN_PAGE, texts: { ...DEFAULT_JOIN_PAGE.texts, en: { ...DEFAULT_JOIN_PAGE.texts.en, ...text } } });
const as = (name: string) => localStorage.setItem("specula-sample-session", name);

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

test("placeholders are filled in once, whatever the names hold", () => {
  expect(fillText("{name} on {server}, {server} {other}", { server: "{name} $&", name: "{server}" })).toBe("{server} on {name} $&, {name} $& {other}");
});

test("a file counts by its content, not its name", async () => {
  expect(await mediaKind(file(PNG))).toBe("image");
  expect(await mediaKind(file("GIF89a"))).toBe("image");
  expect(await mediaKind(file("\0\0\0\x20ftypavif"))).toBe("image");
  expect(await mediaKind(file("\0\0\0\x20ftypisom"))).toBe("video");
  expect(await mediaKind(file("\x1aE\xdf\xa3\x9fB\x86\x81\x01B\x82\x84webm"))).toBe("video");
  expect(await mediaKind(file("\0\0\0\x20ftypheic"))).toBeNull();
  expect(await mediaKind(file('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
});

test("only admins see and change the whitelist page", async () => {
  const api = createSampleApi();
  as("mira");
  expect(await settle(api.settings("survival").then(({ join }) => join))).toBeInstanceOf(Error);
  expect(await settle(api.saveSettings("survival", { join: withText({ heading: "Hi" }) }))).toBeInstanceOf(Error);
  expect(await settle(api.uploadBackground("survival", "join", file(PNG)))).toBeInstanceOf(Error);
  as("admin");
  expect(await settle(api.settings("survival").then(({ join }) => join))).toEqual(DEFAULT_JOIN_PAGE);
});

test("a page with a foreign background, a long text or an unknown form is not saved", async () => {
  const api = createSampleApi();
  const other = (await settle(api.uploadBackground("creative", "join", file(PNG)))) as { url: string; kind: "image"; name: string };
  const look = (background: typeof other) => ({ ...DEFAULT_JOIN_PAGE, look: { background, form: "side" as const } });
  for (const page of [
    look({ url: "https://example.org/pixel.png", kind: "image", name: "pixel.png" }),
    look(other),
    withText({ button: "x".repeat(JOIN_TEXTS.button + 1) }),
    { ...DEFAULT_JOIN_PAGE, look: { background: null, form: "top" as "side" } },
    { ...DEFAULT_JOIN_PAGE, note: "no" as JoinPage["note"] },
  ])
    expect(await settle(api.saveSettings("survival", { join: page }))).toBeInstanceOf(Error);
  expect(await settle(api.settings("survival").then(({ join }) => join))).toEqual(DEFAULT_JOIN_PAGE);
});

test("a file that is too big is refused", async () => {
  const big = file(PNG);
  Object.defineProperty(big, "size", { value: MEDIA_MB * 1_000_000 + 1 });
  expect(await settle(createSampleApi().uploadBackground("survival", "join", big))).toBeInstanceOf(Error);
  expect(made).toBe(0);
});

test("the link carries the page, and a file is let go once a save no longer needs it", async () => {
  const api = createSampleApi();
  const upload = async () => (await settle(api.uploadBackground("survival", "join", file(PNG)))) as { url: string; kind: "image"; name: string };
  const save = (background: Awaited<ReturnType<typeof upload>> | null) => settle(api.saveSettings("survival", { join: { ...withText({ heading: " Hi {name} " }), look: { background, form: "center" } } }));
  const first = await upload();
  await save(first);
  expect(await settle(api.invite("demo"))).toMatchObject({ page: { look: { background: { ...first, name: "background.png" }, form: "center" }, texts: { en: { heading: "Hi {name}" } } } });

  const second = await upload();
  expect(revoked).toEqual([]);
  const third = await upload();
  expect(revoked).toEqual([]);
  const fourth = await upload();
  expect(revoked).toEqual([second.url]);
  await save(fourth);
  expect(revoked).toEqual([second.url, first.url, third.url]);
  await save(null);
  expect(revoked).toEqual([second.url, first.url, third.url, fourth.url]);
});

test("a file that arrives while the page saves can be saved next, and the save still finds its own", async () => {
  const api = createSampleApi();
  const page = (background: Media) => ({ ...DEFAULT_JOIN_PAGE, look: { background, form: "side" as const } });
  const first = (await settle(api.uploadBackground("survival", "join", file(PNG)))) as Media;
  const upload = api.uploadBackground("survival", "join", file(PNG));
  await vi.advanceTimersByTimeAsync(300);
  const save = settle(api.saveSettings("survival", { join: page(first) }));
  expect(await save).not.toBeInstanceOf(Error);
  const second = await upload;
  expect(revoked).toEqual([]);
  expect(await settle(api.saveSettings("survival", { join: page(second) }))).not.toBeInstanceOf(Error);
  expect(revoked).toEqual([first.url]);
});

test("a new sample lets the files of the old one go", async () => {
  const { api, hands } = createSample();
  const media = (await settle(api.uploadBackground("survival", "join", file(PNG)))) as Media;
  hands.end();
  expect(revoked).toEqual([media.url]);
});

test("without the question a sent note is left out", async () => {
  const api = createSampleApi();
  await settle(api.saveSettings("survival", { join: { ...DEFAULT_JOIN_PAGE, note: "off" } }));
  expect(await settle(api.requestJoin("demo", "Wandervogel", "Hi"))).toBe("sent");
  const seen: unknown[] = [];
  api.connect((event) => event.type === "server" && seen.push(event.server.requests[0]))();
  expect(seen[0]).toMatchObject({ name: "Wandervogel", note: undefined });
});

test("an upload that is no picture is refused, a long file name is cut", async () => {
  const api = createSampleApi();
  expect(await settle(api.uploadBackground("survival", "join", file("<svg>")))).toBeInstanceOf(Error);
  expect(made).toBe(0);
  const media = (await settle(api.uploadBackground("survival", "join", file(PNG, `${"x".repeat(200)}.png`)))) as { name: string };
  expect(media.name).toHaveLength(100);
});

test("a right lost while the file uploads stops it", async () => {
  const api = createSampleApi();
  const work = api.uploadBackground("survival", "join", file(PNG)).catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(100);
  as("mira");
  await vi.advanceTimersByTimeAsync(1000);
  expect(await work).toBeInstanceOf(Error);
  expect(made).toBe(0);
});

test("a removed server takes its page and files with it", async () => {
  const { api, hands } = createSample();
  const media = (await settle(api.uploadBackground("creative", "join", file(PNG)))) as { url: string; kind: "image"; name: string };
  await settle(api.saveSettings("creative", { join: { ...withText({ heading: "Hi" }), look: { background: media, form: "side" } } }));
  hands.removeServers();
  expect(revoked).toEqual([media.url]);
});

test("settings saved before the switch for links existed have them on, a saved choice stays", () => {
  const { links: _, waitHours: __, ...old } = DEFAULT_JOIN_PAGE;
  expect(readJoinPage(old)).toEqual(DEFAULT_JOIN_PAGE);
  expect(readJoinPage({ ...old, links: false }).links).toBe(false);
});

test("a text that wants the Discord name gives way when nobody knows it, any other stays", () => {
  expect(ownText(" Hi {name} on {server} ", "{name}", "{server}")).toBe("Hi {server} on {name}");
  expect(ownText("Hi {name} on {server}", "Survival", null)).toBeNull();
  expect(ownText("Welcome to {server}", "{name}", null)).toBe("Welcome to {name}");
  expect(ownText("  ", "Survival", "wanda.w")).toBeNull();
});

test("the dev tools' own look is one that can be saved again", async () => {
  const { api, dev } = createSampleDev();
  const media = (await settle(api.uploadBackground("survival", "join", file(PNG)))) as { url: string; kind: "image"; name: string };
  await settle(api.saveSettings("survival", { join: { ...withText({ heading: "Hi" }), look: { background: media, form: "side" } } }));
  dev.joinLook("survival", "center");
  const page = (await settle(api.settings("survival").then(({ join }) => join))) as JoinPage;
  expect(page).toMatchObject({ look: { background: media, form: "center" }, note: "off" });
  expect(await settle(api.saveSettings("survival", { join: page }))).not.toBeInstanceOf(Error);
});

test("a note saved as yes or no is read as optional or off, a missing one as optional, and one of the three stays", () => {
  const { note: _, ...old } = DEFAULT_JOIN_PAGE;
  expect([{ askNote: true }, { askNote: false }, {}, { note: "required" as const }, { askNote: false, note: "optional" as const }].map((saved) => readJoinPage({ ...old, ...saved }).note)).toEqual(["optional", "off", "optional", "required", "optional"]);
  expect(readJoinPage({ ...old, askNote: true })).toEqual(DEFAULT_JOIN_PAGE);
});

test("anything but the three words is refused, and nothing changes", async () => {
  const { api } = createSample();
  for (const note of ["", "Required", true, false, null, undefined, 1, ["required"], {}, "constructor"]) expect([note, await settle(api.saveSettings("survival", { join: { note } as never }))]).toEqual([note, new Error("The note is off, optional or required")]);
  expect((await settle(api.settings("survival"))) as object).toMatchObject({ join: { note: "optional" } });
});

test("what nobody can see is no note, the rest stays as it was typed", () => {
  for (const nothing of ["", "   ", "\n\r\n \u2028", "\u0007\u0000\t", "\u200b\u2060\ufeff", "\u3164\u2800\u00ad"]) expect(tidyNote(nothing)).toBe("");
  expect(tidyNote(" Hi\r\n\u05d0 \ud83d\udc69\u200d\ud83c\udf3e ")).toBe("Hi\n\u05d0 \ud83d\udc69\u200d\ud83c\udf3e");
  expect(tidyNote("x".repeat(300))).toHaveLength(200);
  expect(tidyNote("Let me \u202enwod\u202c in")).toBe("Let me nwod in");
});

test("/whitelist follows the server's value: a missing note uses nothing up, off drops one", async () => {
  const { api, hands } = createSample();
  const save = (note: JoinPage["note"]) => settle(api.saveSettings("survival", { join: { note } }));
  const theirs = () => hands.servers()[0].requests.find(({ discord }) => discord === "wanda.w");
  await save("required");
  expect(await settle(api.invite("demo"))).toMatchObject({ page: { note: "required" } });
  for (const nothing of ["", " \n ", "\u0007", "\u200b"]) expect(await settle(api.requestJoin("demo", "Wandervogel", nothing))).toBe("note");
  // Before the name is looked at, so it says nothing about it.
  for (const name of ["mossfox", "XX_Griefer_xx"]) expect(await settle(api.requestJoin("demo", name, ""))).toBe("note");
  expect(theirs()).toBeUndefined();
  expect(await settle(api.requestJoin("demo", "Wandervogel", " Hi "))).toBe("sent");
  expect(theirs()?.note).toBe("Hi");
  for (const [value, typed, kept] of [["off", "Hi", undefined], ["optional", "\u200b", undefined], ["optional", "Hi", "Hi"]] as const) {
    await save(value);
    hands.invites.set(`${value}${typed}`, { server: "survival", discord: "wanda.w", until: 0, used: false });
    expect(await settle(api.requestJoin(`${value}${typed}`, "Wandervogel", typed))).toBe("sent");
    expect(theirs()).toMatchObject({ name: "Wandervogel" });
    expect(theirs()?.note).toBe(kept);
  }
});

test("after a decline the same Discord person gets no new link until the wait is over, by the number saved now", async () => {
  const { api, dev } = createSampleDev();
  const HOUR = 3_600_000;
  const status = async (token: string) => ((await settle(api.invite(token))) as { status: string }).status;
  const fresh = () => status(dev.invite("fresh", "survival"));
  const wait = async (waitHours: number) => settle(api.saveSettings("survival", { join: { ...((await settle(api.settings("survival"))) as { join: JoinPage }).join, waitHours } }));
  const first = dev.invite("fresh", "survival");
  const before = dev.invite("fresh", "survival");
  expect(await settle(api.requestJoin(first, "Wandervogel", ""))).toBe("sent");
  const at = Date.now();
  await settle(api.answerRequest("survival", dev.servers()[0].requests[0].id, false));
  expect([await status(before), await status(first)]).toEqual(["expired", "used"]);
  expect(await settle(api.requestJoin(before, "Wandervogel", ""))).toBe("expired");
  vi.setSystemTime(at + HOUR - 60_000);
  expect(await fresh()).toBe("expired");
  vi.setSystemTime(at + HOUR + 60_000);
  expect(await fresh()).toBe("open");
  await wait(168);
  expect(await fresh()).toBe("expired");
  await wait(0);
  expect(await fresh()).toBe("open");
});
