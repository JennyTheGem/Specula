import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEFAULT_JOIN_PAGE, fillText, JOIN_TEXTS, ownText, readJoinPage, type JoinPage } from "./joinPage";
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
    { ...DEFAULT_JOIN_PAGE, askNote: "no" as unknown as boolean },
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
  await settle(api.saveSettings("survival", { join: { ...DEFAULT_JOIN_PAGE, askNote: false } }));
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
  const { links: _, ...old } = DEFAULT_JOIN_PAGE;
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
  expect(page).toMatchObject({ look: { background: media, form: "center" }, askNote: false });
  expect(await settle(api.saveSettings("survival", { join: page }))).not.toBeInstanceOf(Error);
});
