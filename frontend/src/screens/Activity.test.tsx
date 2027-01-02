import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import { own } from "../api/testOwn";
import App from "../App";
import i18n from "../i18n";
import { setSession, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(search = "") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers", `/activity${search}`] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("region", { name: "Activity" });
  const rows = () => [...document.querySelectorAll(".activityRow:not(.loadingRow)")].map((row) => row.querySelector(".beyListRow__main")!);
  await vi.waitFor(() => expect(document.querySelector(".activityList .beySkeleton")).toBeNull());
  return { router, rows, texts: () => rows().map((row) => row.textContent ?? "") };
}
const chip = (name: string) => screen.getByRole("button", { name });

/** Keeps every call of one function waiting until the test lets it through or fails it. */
function hold(name: "activity") {
  const real = api[name] as (...args: unknown[]) => Promise<unknown>;
  const calls: { pass: () => void; fail: () => void }[] = [];
  const spy = vi.spyOn(api, name).mockImplementation(((...args: unknown[]) => new Promise((resolve, reject) => calls.push({ pass: () => resolve(real(...args)), fail: () => reject(new Error("no")) }))) as never);
  return { spy, pass: (i = 0) => act(async () => calls[i].pass()), fail: (i = 0) => act(async () => calls[i].fail()) };
}

const loading = () => screen.queryByRole("status", { name: "Loading the activity" });
const busy = () => chip("Try again").getAttribute("aria-busy") === "true";

test("the log has a skeleton, a failed look that tries again with the filters at work, and then the list", async () => {
  const log = hold("activity");
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/activity"] })} />);
  await screen.findByRole("status", { name: "Loading the activity" });
  await vi.waitFor(() => expect(log.spy).toHaveBeenCalled());
  expect(document.querySelectorAll(".activityRow.loadingRow")).toHaveLength(8);
  await log.fail();
  expect(loading()).toBeNull();
  // Another filter loads on its own, the failure was the old one's.
  fireEvent.click(chip("Settings"));
  await vi.waitFor(() => expect(loading()).not.toBeNull());
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await log.fail(1);
  chip("Try again").focus();
  fireEvent.click(chip("Try again"));
  expect(busy()).toBe(true);
  await log.pass(2);
  await vi.waitFor(() => expect(document.querySelectorAll(".activityRow")).toHaveLength(4));
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Account"));
});

test("a list that could not be refreshed stays, and says so with a way to try again", async () => {
  const { rows } = await open();
  const log = hold("activity");
  await act(async () => dev!.addActivity());
  await log.fail();
  expect(rows()).toHaveLength(50);
  fireEvent.click(chip("Try again"));
  expect(busy()).toBe(true);
  await log.pass(1);
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(50));
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("older entries that did not come can be asked for again", async () => {
  const { rows } = await open();
  const log = hold("activity");
  fireEvent.click(chip("Show older"));
  expect(chip("Show older").getAttribute("aria-busy")).toBe("true");
  fireEvent.click(chip("Show older"));
  expect(log.spy).toHaveBeenCalledOnce();
  await log.fail();
  await screen.findByText("Could not load older entries. Try again.", { selector: ".beyToast__message" });
  expect([rows().length, chip("Show older").getAttribute("aria-busy")]).toEqual([50, null]);
});

test("without live data the page says so instead of loading forever", async () => {
  let send!: Parameters<typeof api.connect>[0];
  const connect = vi.spyOn(api, "connect").mockImplementation((onEvent) => ((send = onEvent), () => {}));
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/activity"] })} />);
  await screen.findByRole("status", { name: "Loading the activity" });
  act(() => send({ type: "lost" }));
  expect(loading()).toBeNull();
  fireEvent.click(chip("Try again"));
  expect(busy()).toBe(true);
  await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
});

test("the newest day comes first, names lead on, and what is gone is only text", async () => {
  const { rows } = await open();
  expect(rows()).toHaveLength(50);
  expect(screen.getAllByRole("heading", { level: 2 })[0].textContent).toMatch(/Today|Yesterday/);
  const accepted = rows().find((row) => row.textContent!.includes("Accepted the join request from PixelPaula"))! as HTMLElement;
  expect(within(accepted).getByRole("link", { name: "PixelPaula" }).getAttribute("href")).toBe("/servers/creative/players/PixelPaula");
  expect(within(accepted).getByRole("link", { name: "Creative" }).getAttribute("href")).toBe("/servers/creative");
  const declined = rows().find((row) => row.textContent!.includes("FreeDiamonds"))! as HTMLElement;
  expect(within(declined).queryByRole("link", { name: "FreeDiamonds" })).toBeNull();
  const gone = rows().filter((row) => row.textContent!.endsWith("Winter event")) as HTMLElement[];
  expect(gone.length).toBeGreaterThan(0);
  for (const row of gone) expect(within(row).queryByRole("link")).toBeNull();
});

test("a stop that was not clean, a start that failed and a server that stays down say so", async () => {
  const real = api.activity;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => {
    const page = await real(...args);
    const own = { at: Date.now(), by: { id: "a4", name: "admin" }, server: { id: "survival", name: "Survival" } };
    return { ...page, entries: [{ ...own, kind: "startFailed", id: "999" }, { ...own, kind: "stopped", unclean: true, id: "998" }, { ...own, kind: "stopped", id: "997" }, { ...own, by: "server", kind: "staysDown", id: "996" }, { ...own, by: "server", kind: "diskStopped", unclean: true, id: "995" }, { ...own, by: "server", kind: "diskKeptOff", id: "994" }, { ...own, kind: "diskStop", on: false, id: "993" }, ...page.entries] };
  });
  const { texts } = await open();
  expect(texts().slice(0, 7)).toEqual([expect.stringContaining("Starting the server failed"), expect.stringMatching(/Stopped the server.*it did not end cleanly/), expect.not.stringContaining("cleanly"), expect.stringContaining("The server kept crashing and stays down"), expect.stringMatching(/Stopped the server because the disk is nearly full.*it did not end cleanly/), expect.stringContaining("The server stays off because the disk is nearly full"), expect.stringContaining("Turned off stopping when the disk is nearly full")]);
});

test("a new entry comes in on top, a filter keeps out what does not match", async () => {
  const { texts } = await open("?kind=players&server=survival&person=a2");
  const before = texts();
  expect(before.length).toBeGreaterThan(0);
  await act(() => api.setRestartAfterCrash("survival", false));
  await act(() => api.kick("survival", "Mossfox", ""));
  expect(texts()).toEqual(before);
  localStorage.setItem("specula-sample-session", "mira");
  await act(() => api.kick("survival", "TinkerTom", "Too loud"));
  localStorage.setItem("specula-sample-session", "admin");
  // The answer to the last event came as mira, who may not read it.
  await act(async () => dev!.addActivity());
  await vi.waitFor(() => expect(texts().length).toBeGreaterThan(before.length));
  expect(texts().some((text) => text.includes("Kicked TinkerTom: Too loud"))).toBe(true);
  expect(texts().slice(-before.length)).toEqual(before);
});

test("a name stops being a link once that player has no page any more", async () => {
  const { texts } = await open();
  await act(() => api.allow("survival", "Waldkauz77"));
  expect(await screen.findByRole("link", { name: "Waldkauz77" })).toBeTruthy();
  await act(() => api.disallow("survival", "Waldkauz77"));
  await vi.waitFor(() => expect(texts().filter((text) => text.includes("Waldkauz77"))).toHaveLength(2));
  expect(screen.queryByRole("link", { name: "Waldkauz77" })).toBeNull();
});

test("filters are in the address, back undoes the last one, and the empty page clears them", async () => {
  const { router, rows } = await open();
  fireEvent.click(chip("Settings"));
  await vi.waitFor(() => expect(router.state.location.search).toBe("?kind=settings"));
  await vi.waitFor(() => expect(rows().length).toBe(4));
  fireEvent.click(chip("Players"));
  await vi.waitFor(() => expect(router.state.location.search).toBe("?kind=players%2Csettings"));
  await act(() => router.navigate(-1));
  expect([chip("Settings"), chip("Players")].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  await act(() => router.navigate("/activity?person=a3&kind=settings,constructor"));
  fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
  await vi.waitFor(() => expect(rows()).toHaveLength(50));
  expect(router.state.location.search).toBe("");
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Server" }));
});

const field = (name: string) => screen.getByRole("combobox", { name });
const choices = () => screen.getAllByRole("option").map((option) => option.textContent);

test("people are picked by their id, and a removed one says so, so two with the same name differ", async () => {
  await api.removeAccount("a2");
  await own(api).confirmPassword("long enough");
  await api.addAccount({ name: "mira", password: "long enough", admin: false, servers: {} });
  await api.setRestartAfterCrash("survival", false);
  localStorage.setItem("specula-sample-session", "mira");
  expect(await own(api).changePassword("wrong", "long enough 2")).toBeNull();
  localStorage.setItem("specula-sample-session", "admin");
  const { router, texts } = await open();
  fireEvent.click(field("Person"));
  expect(choices()).toEqual(["Everyone", "admin", "jonas", "mira", "miraRemoved", "tobiRemoved"]);
  fireEvent.click(screen.getAllByRole("option", { name: "mira" })[1]);
  await vi.waitFor(() => expect(router.state.location.search).toBe("?person=a2"));
  expect(field("Person").textContent).toBe("mira Removed");
  await vi.waitFor(() => expect(texts().length).toBeGreaterThan(5));
  expect(texts().every((text) => text.includes("mira"))).toBe(true);
  await act(() => router.navigate("/activity?person=a8"));
  await vi.waitFor(() => expect(texts()).toHaveLength(1));
  expect([field("Person").textContent, texts()[0]]).toEqual(["mira", expect.stringContaining("miraTyped a wrong password")]);
});

test("two removed ones with the same name say when they did something last", async () => {
  const real = api.activity;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => {
    const page = await real(...args);
    const twin = (id: string, day: number) => ({ id, name: "tobi", removed: true, last: new Date(2026, 9, day, 14, 5).getTime() });
    return { ...page, people: [...page.people.filter(({ name }) => name !== "tobi"), twin("x1", 20), twin("x2", 3)] };
  });
  await open();
  fireEvent.click(field("Person"));
  expect(choices().slice(-2)).toEqual([expect.stringMatching(/^tobiRemoved, last entry .*\b20\b.*:05/), expect.stringMatching(/^tobiRemoved, last entry .*\b3\b.*:05/)]);
  fireEvent.click(screen.getAllByRole("option").at(-1)!);
  await vi.waitFor(() => expect(field("Person").textContent).toBe("tobi Removed"));
});

test("an id that is not in the log is picked but finds nothing, and a name is no id", async () => {
  const log = hold("activity");
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/activity?person=mira"] });
  render(<RouterProvider router={router} />);
  await vi.waitFor(() => expect(log.spy).toHaveBeenCalled());
  // Whose id it is comes with the answer.
  expect(field("Person").textContent).toBe("Person");
  await log.pass();
  await screen.findByRole("button", { name: "Clear filters" });
  expect(field("Person").textContent).toBe("mira");
  expect(document.querySelectorAll(".activityRow")).toHaveLength(0);
});

test("older entries follow, and the first of them gets the focus", async () => {
  const { rows } = await open();
  const more = screen.getByRole("button", { name: "Show older" });
  const oldest = rows()[49];
  more.focus();
  fireEvent.click(more);
  fireEvent.click(more);
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(50));
  // The rows that were there stay the same ones, a screen reader keeps its place.
  expect(oldest.isConnected).toBe(true);
  const total = rows().length;
  expect(new Set(rows()).size).toBe(total);
  expect(document.activeElement).toBe(rows()[50].closest("li"));
  expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  // A live entry leaves them there.
  await act(async () => dev!.addActivity());
  expect(rows()).toHaveLength(total + 1);
});

test("going back from a player keeps the older entries, another account starts over", async () => {
  const { router, rows, texts } = await open();
  fireEvent.click(screen.getByRole("button", { name: "Show older" }));
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(50));
  const before = texts();
  const away = async () => {
    fireEvent.click(screen.getAllByRole("link", { name: "PixelPaula" })[0]);
    await screen.findByRole("heading", { name: "PixelPaula" });
  };
  await away();
  // Slow, so only what was kept can be there.
  vi.spyOn(api, "activity").mockReturnValue(new Promise(() => {}));
  await act(async () => router.navigate(-1));
  await vi.waitFor(() => expect(texts()).toEqual(before));
  await act(async () => router.navigate(1));
  act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a9", name: "second", admin: true, servers: {}, ownPassword: true } }));
  await act(async () => router.navigate(-1));
  await screen.findByRole("region", { name: "Activity" });
  expect(rows()).toHaveLength(0);
});

test("failed sign ins say how often, one reads as it always did, and the number goes up in its place", async () => {
  const { rows, texts } = await open("?kind=accounts");
  const failed = () => texts().filter((text) => /Could not sign in|fehlgeschlagen/.test(text)).map((text) => text.replace(/^.*?(?=admin|Un|mira)/, ""));
  expect(failed()).toEqual(["adminCould not sign in", "Unknown nameCould not sign in 9 times", "Unknown nameCould not sign in 23 times"]);
  const real = api.activity;
  // As an old entry of the backend, without a count.
  vi.spyOn(api, "activity").mockImplementation(async (...args) => {
    const page = await real(...args);
    return { ...page, entries: page.entries.map((entry) => (entry.kind === "signInFailed" && entry.count === 9 ? { ...entry, count: undefined } : entry)) };
  });
  for (let i = 0; i < 2; i++) await act(() => api.signIn("mira", "wrong"));
  await vi.waitFor(() => expect(failed()[0]).toBe("miraCould not sign in 2 times"));
  expect(failed()[2]).toBe("Unknown nameCould not sign in");
  const [row] = rows();
  await act(() => api.signIn("mira", "wrong"));
  await vi.waitFor(() => expect(failed()[0]).toBe("miraCould not sign in 3 times"));
  expect(rows()[0]).toBe(row);
  await act(() => i18n.changeLanguage("de"));
  expect(failed().slice(0, 2)).toEqual(["miraAnmeldung 3-mal fehlgeschlagen", "adminAnmeldung fehlgeschlagen"]);
});

test("a wrong password in a session and what the last one does have their own words", async () => {
  const { texts } = await open("?kind=accounts");
  expect(texts().join()).toContain("jonasTyped a wrong password 3 times while signed in");
  await act(() => own(api).confirmPassword("wrong"));
  await vi.waitFor(() => expect(texts()[0]).toContain("adminTyped a wrong password while signed in"));
  const real = api.activity;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => {
    const page = await real(...args);
    return { ...page, entries: [{ kind: "triedTooOften", id: "999", at: Date.now(), by: { id: "a4", name: "admin" }, server: null }, ...page.entries] };
  });
  await act(async () => dev!.addActivity());
  await vi.waitFor(() => expect(texts()[0]).toContain("adminWas signed out after too many wrong passwords"));
  await act(() => i18n.changeLanguage("de"));
  expect(texts().slice(0, 2).join()).toMatch(/Nach zu vielen falschen Passwörtern abgemeldet.*Passwort in offener Sitzung falsch eingegeben/);
  expect(texts().join()).toContain("jonasPasswort in offener Sitzung 3-mal falsch eingegeben");
});

test("everything about two-factor has its words in both languages", async () => {
  const kinds = [{ kind: "twoFactorOn" }, { kind: "twoFactorAgain" }, { kind: "twoFactorOff" }, { kind: "twoFactorReset", account: "mira" }, { kind: "recoveryCodesMade" }, { kind: "recoveryCodeUsed" }, { kind: "codeMissing", count: 1 }, { kind: "codeMissing", count: 4 }] as const;
  const real = api.activity;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => ({ ...(await real(...args)), entries: kinds.map((deed, i) => ({ ...deed, id: String(i), at: Date.now(), by: { id: "a4", name: "admin" }, server: null })) }));
  const { texts } = await open("?kind=accounts");
  const said = () => texts().map((text) => text.replace(/^.*?admin/, ""));
  expect(said()).toEqual(["Turned on two-factor sign in", "Set up two-factor sign in again", "Turned off two-factor sign in", "Reset two-factor sign in for mira", "Made new recovery codes", "Used a recovery code", "Typed the right password, but no right code followed", "Typed the right password 4 times, but no right code followed"]);
  await act(() => i18n.changeLanguage("de"));
  expect(said()).toEqual(["Zwei-Faktor-Anmeldung eingeschaltet", "Zwei-Faktor-Anmeldung neu eingerichtet", "Zwei-Faktor-Anmeldung ausgeschaltet", "Zwei-Faktor-Anmeldung von mira zurückgesetzt", "Neue Wiederherstellungscodes erstellt", "Einen Wiederherstellungscode benutzt", "Richtiges Passwort eingegeben, aber kein richtiger Code danach", "4-mal das richtige Passwort eingegeben, aber kein richtiger Code danach"]);
});

test("a new and a changed account say what they may do now, a password alone and an old entry do not", async () => {
  const none = { password: "long enough", admin: false, servers: {} };
  await own(api).confirmPassword("long enough");
  await api.addAccount({ ...none, name: "nils", servers: { survival: "moderator", creative: "helper", modded: "helper" } });
  await api.addAccount({ ...none, name: "nobody" });
  await api.addAccount({ ...none, name: "second", admin: true });
  await api.changeAccount("a2", { password: "long enough", servers: { creative: null } });
  await api.changeAccount("a2", { password: "long enough" });
  const real = api.activity;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => {
    const page = await real(...args);
    const old = { at: Date.now(), by: { id: "a4", name: "admin" }, server: null, account: "lotte" };
    return { ...page, entries: [{ ...old, id: "999", kind: "accountChanged", parts: ["role"] }, { ...old, id: "998", kind: "accountAdded" }, ...page.entries] };
  });
  const { texts } = await open("?kind=accounts");
  const said = () => texts().slice(0, 7).map((text) => text.slice(text.indexOf("admin") + 5));
  expect(said()).toEqual([
    "Changed the account lotte: role",
    "Added the account lotte",
    "Changed the account mira: password",
    "Changed the account mira: servers and password, now moderator on 1 server",
    "Added the account second: admin",
    "Added the account nobody: without access",
    "Added the account nils: moderator on 1 server and helper on 2 servers",
  ]);
  await act(() => i18n.changeLanguage("de"));
  expect(said().slice(3)).toEqual([
    "Konto mira geändert: Server und Passwort, jetzt Moderator auf 1 Server",
    "Konto second hinzugefügt: Admin",
    "Konto nobody hinzugefügt: ohne Zugriff",
    "Konto nils hinzugefügt: Moderator auf 1 Server und Helfer auf 2 Servern",
  ]);
});

test("an entry names admins of a server apart from overall ones, and one from before there were any reads as it did", async () => {
  const real = api.activity;
  const roles = [{ admin: 1, moderator: 0, helper: 1 }, { admin: 2, moderator: 1, helper: 0 }, { admin: 0, moderator: 0, helper: 0 }, { moderator: 2, helper: 0 }, "admin"] as const;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => ({
    ...(await real(...args)),
    entries: roles.map((role, i) => ({ id: String(999 - i), at: Date.now(), by: { id: "a4", name: "admin" }, server: null, account: "nora", kind: "accountChanged", parts: ["role"], role })),
  }));
  const { texts } = await open("?kind=accounts");
  const said = () => texts().map((text) => text.slice(text.indexOf(", ") + 2));
  expect(said()).toEqual(["now admin on 1 server and helper on 1 server", "now admin on 2 servers and moderator on 1 server", "now without access", "now moderator on 2 servers", "now admin"]);
  await act(() => i18n.changeLanguage("de"));
  expect(said()).toEqual(["jetzt Admin auf 1 Server und Helfer auf 1 Server", "jetzt Admin auf 2 Servern und Moderator auf 1 Server", "jetzt ohne Zugriff", "jetzt Moderator auf 2 Servern", "jetzt Admin"]);
});

test("a command on the machine has its own words", async () => {
  const { texts } = await open("?kind=accounts");
  expect(texts().join()).toContain("By command lineChanged the account jonas: password");
  await act(() => i18n.changeLanguage("de"));
  expect(texts().join()).toContain("Per KommandozeileKonto jonas geändert: Passwort");
});

test("a moderator has no such page, and an admin who loses the role is sent away", async () => {
  const { router } = await open();
  act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a2", name: "mira", admin: false, servers: { survival: "moderator" }, ownPassword: true } }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/servers"));
  expect(screen.queryByRole("link", { name: "Activity" })).toBeNull();
});

test("invite links: made, ended, and who came by one", async () => {
  const token = dev!.link("direct", "survival");
  await api.requestJoin(token, "Waldkauz", "");
  await api.makeLink("creative", { name: "", lasts: 3_600_000, uses: 3, direct: true, note: "off" });
  await api.endLink("creative", dev!.servers()[1].links![0].id);
  for (const direct of [false, true]) await api.makeLink("creative", { name: "", lasts: null, uses: null, direct, note: "off" });
  for (const direct of [false, true]) await api.makeLink("creative", { name: "", lasts: 86_400_000, uses: null, direct, note: "off" });
  const { texts, rows } = await open("?kind=players");
  expect(texts().slice(0, 7).map((text) => text.replace(/^.*?[AP]M/, ""))).toEqual([
    "adminMade an invite link: any number of players, join at once, 1 dayCreative",
    "adminMade an invite link: any number of players, ask first, 1 dayCreative",
    "adminMade an invite link: any number of players, join at once, foreverCreative",
    "adminMade an invite link: any number of players, ask first, foreverCreative",
    "adminEnded an invite link from adminCreative",
    "adminMade an invite link: 3 players, join at once, 1 hourCreative",
    "By itselfWaldkauz got on the whitelist with an invite link from ownerSurvival",
  ]);
  within(rows()[6] as HTMLElement).getByRole("link", { name: "Waldkauz" });
});

test("the name of a file shows what it hides, as text", async () => {
  const page = await api.activity({});
  const one = { ...page.entries[0], count: undefined, file: "<b>evil\u202Egpj.jar" };
  vi.spyOn(api, "activity").mockResolvedValue({ ...page, entries: [{ ...one, id: "1", kind: "modRemoved" }, { ...one, id: "2", kind: "modSwitched", on: false }] as typeof page.entries });
  const { texts } = await open();
  expect(texts().join()).toContain("Deleted the file <b>evil\uFFFDgpj.jar");
  expect(texts().join()).toContain("Switched off <b>evil\uFFFDgpj.jar");
});

test("the log says who became, was made or stopped being an owner, in both languages", async () => {
  const real = api.activity;
  const deeds = [{ kind: "handedOver" }, { kind: "ownerGiven" }, { kind: "ownerTaken" }, { kind: "ownerGivenUp" }, { kind: "accountChanged", parts: ["servers"], role: "coOwner" }] as const;
  vi.spyOn(api, "activity").mockImplementation(async (...args) => ({
    ...(await real(...args)),
    entries: deeds.map((deed, i) => ({ ...deed, parts: ["servers"], id: String(999 - i), at: Date.now(), by: { id: "a4", name: "admin" }, server: null, account: "cora" })),
  }));
  const { texts } = await open("?kind=accounts");
  const said = () => texts().map((text) => text.slice(text.indexOf("admin") + "admin".length));
  expect(said()).toEqual(["Handed the main owner role to cora", "Made cora an owner", "Took the owner role from cora", "Gave up their owner role", expect.stringMatching(/now owner$/)]);
  await act(() => i18n.changeLanguage("de"));
  expect(said()).toEqual(["Haupt-Owner-Rolle an cora übergeben", "cora zum Owner gemacht", "cora die Owner-Rolle genommen", "Eigene Owner-Rolle abgegeben", expect.stringMatching(/jetzt Owner$/)]);
});
