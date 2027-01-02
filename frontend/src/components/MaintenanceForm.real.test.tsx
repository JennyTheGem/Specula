import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Server } from "../api";
import i18n from "../i18n";
import { getToasts, toast } from "./beyond/primitives/toast/toastQueue";
import MaintenanceForm from "./MaintenanceForm";
import MaintenanceSwitch from "./MaintenanceSwitch";

vi.mock("../api/devSource", () => ({ isSample: false, pickReal() {} }));

const saved = { players: ["lena_baut"], message: "Back at six", always: { operators: true, admins: true }, operators: [], admins: [], language: "en" };
const server = { id: "one", name: "Survival", type: "Paper", state: "online", online: [{ name: "TinkerTom" }], whitelist: [], banned: [], maintenance: null } as unknown as Server;
const running = { ...server, maintenance: { since: 0, always: saved.always } };

/** What the backend says to a change. */
let answer: () => Response;
const send = vi.fn<typeof fetch>(async (_, init) => (init?.method === "GET" ? new Response(JSON.stringify(saved)) : answer()));
const changes = () => send.mock.calls.filter(([, init]) => init?.method !== "GET").map(([address, init]) => [address, init?.method, init?.body && JSON.parse(String(init.body))]);
const refuse = (status: number, body: object) => () => new Response(JSON.stringify(body), { status });
const messages = () => getToasts().map((one) => one.message);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", send);
  send.mockClear();
  answer = () => new Response(null, { status: 204 });
  await i18n.changeLanguage("en");
});
afterEach(() => {
  cleanup();
  for (const { id } of getToasts()) toast.dismiss(id);
  vi.unstubAllGlobals();
});

const show = (one: Server) => render(<MemoryRouter><MaintenanceSwitch server={one} hint="" /></MemoryRouter>);

/** The dialog that turns it on, or changes it when it is on already. */
async function open(one: Server) {
  show(one);
  fireEvent.click(one.maintenance ? screen.getByRole("button", { name: i18n.t("maintenance.change") }) : screen.getByRole("switch"));
  const dialog = within(await screen.findByRole("dialog"));
  const message = (await dialog.findByRole("textbox", { name: i18n.t("maintenance.message") })) as HTMLInputElement;
  const submit = () => fireEvent.click(dialog.getByRole("button", { name: i18n.t(one.maintenance ? "accounts.save" : "maintenance.begin") }));
  return { dialog, message, submit };
}

test("turning on and changing send the names, the text and whether to kick", async () => {
  const start = await open(server);
  fireEvent.change(start.message, { target: { value: "Bye" } });
  fireEvent.click(start.dialog.getByRole("radio", { name: /Kick them now/ }));
  start.submit();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(changes()).toEqual([["/api/servers/one/maintenance", "PUT", { players: ["lena_baut"], message: "Bye", kick: true }]]);
  expect(messages()).toContain("Survival is under maintenance");

  cleanup();
  send.mockClear();
  const change = await open(running);
  change.submit();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(changes()).toEqual([["/api/servers/one/maintenance", "PUT", { players: ["lena_baut"], message: "Back at six", kick: false }]]);
});

test.each(["Paper", "Vanilla"] as const)("the text has the same honest label and hint on %s, in both languages", async (type) => {
  for (const [language, label, hint] of [
    ["en", "What kicked players read", "Anyone else who tries to join sees Minecraft's own whitelist text."],
    ["de", "Was gekickte Spieler lesen", "Wer sonst beitreten will, sieht den Whitelist-Text von Minecraft."],
  ]) {
    await i18n.changeLanguage(language);
    const { dialog } = await open({ ...server, type });
    dialog.getByRole("textbox", { name: label, description: (said) => said.startsWith(hint) });
    cleanup();
  }
});

test.each([
  ["en", server, "Could not turn on maintenance. There is no Minecraft account called Nobody99"],
  ["en", running, "The change was not saved. There is no Minecraft account called Nobody99"],
  ["de", server, "Die Wartung ließ sich nicht einschalten. Es gibt kein Minecraft-Konto namens Nobody99"],
  ["de", running, "Die Änderung wurde nicht gespeichert. Es gibt kein Minecraft-Konto namens Nobody99"],
])("in %s a name that nobody has is said", async (language, one, said) => {
  await i18n.changeLanguage(language);
  answer = refuse(404, { error: "noSuchPlayer", player: "Nobody99" });
  (await open(one)).submit();
  await waitFor(() => expect(messages()).toContain(said));
  expect(screen.getByRole("dialog")).toBeTruthy();
});

const nothing = (): Response => {
  throw new TypeError("no connection");
};

test.each([
  ["busy", refuse(409, { error: "busy" }), "The change was not saved. Something else is happening to Survival right now. Try again in a moment."],
  ["noLine", refuse(409, { error: "noLine" }), "The change was not saved. Specula has no connection to Survival right now. Try again in a moment."],
  ["notTaken", refuse(409, { error: "notTaken" }), "The change was not saved. Survival did not confirm it, so everything is as before."],
  ["wait", refuse(429, { error: "wait", waitFor: 60_000 }), "The change was not saved. Specula looked up too many names at Mojang. Try again in a minute."],
  ["mojangDown", refuse(502, { error: "mojangDown" }), "The change was not saved. Mojang does not answer right now. Try again later."],
  ["no answer", nothing, "No answer about Survival. Check whether it worked."],
])("%s is said, and the form stays with what was typed", async (_, refused, said) => {
  answer = refused;
  // Alone, so that closing is seen at once and not only when the dialog has left.
  const onClose = vi.fn();
  render(<MemoryRouter><MaintenanceForm server={running} change busy={false} onClose={onClose} /></MemoryRouter>);
  const message = (await screen.findByRole("textbox", { name: "What kicked players read" })) as HTMLInputElement;
  const kick = screen.getByRole("radio", { name: /Kick them now/ }) as HTMLInputElement;
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.change(message, { target: { value: "Back at seven" } });
  fireEvent.click(kick);
  submit();
  await waitFor(() => expect(messages()).toContain(said));
  expect(onClose).not.toHaveBeenCalled();
  expect(message.value).toBe("Back at seven");
  expect(kick.checked).toBe(true);
  screen.getByRole("button", { name: "Remove lena_baut" });

  // And the same goes out again.
  answer = () => new Response(null, { status: 204 });
  submit();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  const typed = ["/api/servers/one/maintenance", "PUT", { players: ["lena_baut"], message: "Back at seven", kick: true }];
  expect(changes()).toEqual([typed, typed]);
});

test("turning it off asks the backend, and says why it stayed on", async () => {
  answer = refuse(409, { error: "noLine" });
  show(running);
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() => expect(messages()).toContain("Could not turn off maintenance. Specula has no connection to Survival right now. Try again in a moment."));
  expect(changes()).toEqual([["/api/servers/one/maintenance", "DELETE", undefined]]);
});
