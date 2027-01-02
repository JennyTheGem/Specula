import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { eventFor } from "../../../shared/visible.ts";
import { api, ApiError, dev, type Account } from "../api";
import App from "../App";
import i18n from "../i18n";
import { applyEvent, startSession, useStore } from "../store";
import { getToasts, toast } from "./beyond/primitives/toast/toastQueue";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false, slow: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string, path = "/players") => {
  localStorage.setItem("specula-sample-session", as);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/survival${path}`] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const section = async (title = "Operators") => (await screen.findByRole("heading", { name: title })).closest("section")!;
const names = (box: HTMLElement) => [...box.querySelectorAll(".playerLink")].map((link) => link.textContent);
const survival = () => dev!.servers()[0];
/** What the backend tells. The sample has to know it too: every 2.5 seconds it tells what it has, which would take it back. */
const change = (patch: object) => {
  Object.assign(survival(), patch);
  return act(() => applyEvent({ type: "server", server: { ...useStore.getState().real[0], ...patch } }));
};
const said = () => getToasts().map(({ message }) => message);
const take = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Take operator away/ });
const question = () => screen.findByRole("alertdialog");
const confirm = async () => {
  const dialog = await question();
  await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Take away" })));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull(), { timeout: 5000 });
};
/** The next deop waits until go. */
function held() {
  const { deop } = api;
  let go!: () => void;
  const wait = new Promise<void>((resolve) => (go = resolve));
  const spy = vi.spyOn(api, "deop").mockImplementation(async (id, name) => (await wait, deop(id, name)));
  return { spy, go: () => act(async () => go()) };
}
const described = (element: Element) => (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
const isOff = (button: HTMLButtonElement) => button.disabled || button.getAttribute("aria-disabled") === "true";

test("an admin sees who is an operator under who plays, and takes it away after a question", async () => {
  open("admin");
  const pane = await section();
  expect(pane.parentElement!.querySelector("h2")!.textContent).toBe("Playing now");
  expect([names(pane), pane.querySelector(".pane__title p")!.textContent]).toEqual([["Mossfox"], "1 player"]);
  within(pane).getByText("Operators get past the whitelist and can use nearly every command, but not stop the server.");
  const button = take();
  expect(button.getAttribute("aria-label") ?? button.textContent).toBe("Take operator away from Mossfox");
  button.focus();
  fireEvent.click(button);
  const dialog = await question();
  within(dialog).getByText("Take operator away from Mossfox?");
  within(dialog).getByText("Only /op in the console gives it back.");
  await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" })));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(survival().operators).toEqual(["Mossfox"]);
  fireEvent.click(take());
  await confirm();
  await within(pane).findByText("Nobody is an operator.");
  expect([survival().operators, said()]).toEqual([[], ["Mossfox is no longer an operator"]]);
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Operators"));
});

test("a server with plugins says that operators can stop it", async () => {
  open("admin");
  const pane = await section();
  change({ type: "Paper" });
  within(pane).getByText("Operators get past the whitelist and can use every command, even to stop the server.");
});

test("a moderator and a helper see no pane, nothing in the menu and nothing on the player's page", async () => {
  for (const as of ["mira", "jonas"]) {
    const router = open(as);
    const online = await section("Playing now");
    expect(screen.queryByRole("heading", { name: "Operators" })).toBeNull();
    expect(useStore.getState().real[0].operators).toEqual([]);
    fireEvent.contextMenu(within(online).getByRole("link", { name: "Mossfox" }));
    if (as === "mira") await screen.findByRole("menuitem", { name: "Copy name" });
    expect(screen.queryByRole("menuitem", { name: /operator/i })).toBeNull();
    await act(() => router.navigate("/servers/survival/players/Mossfox"));
    await screen.findByRole("heading", { level: 1, name: "Mossfox" });
    expect([screen.queryByText("Operator in the game"), screen.queryByRole("button", { name: /operator/i })]).toEqual([null, null]);
    cleanup();
    useStore.setState({ session: null, servers: [], real: [], loaded: false });
  }
});

test("who is admin of one server sees its operators only, and a lost answer still counts as done there", async () => {
  const nora: Account = { id: "nora", name: "nora", admin: false, servers: { survival: "admin", creative: "helper" }, ownPassword: true };
  const { connect, session, deop } = api;
  vi.spyOn(api, "session").mockImplementation(async () => ({ ...(await session()), account: nora }) as Awaited<ReturnType<typeof session>>);
  vi.spyOn(api, "connect").mockImplementation((hear) => connect((event) => {
    const mine = eventFor(nora, event);
    if (mine) hear(mine);
  }));
  const router = open("admin");
  expect(names(await section())).toEqual(["Mossfox"]);
  expect(useStore.getState().real.map(({ id, operators }) => [id, operators])).toEqual([["survival", ["Mossfox"]], ["creative", []]]);
  vi.spyOn(api, "deop").mockImplementationOnce(async (...args) => {
    await deop(...args);
    throw new Error("The answer got lost");
  });
  fireEvent.click(take());
  await confirm();
  await waitFor(() => expect(said()).toEqual(["Mossfox is no longer an operator"]));
  await act(() => router.navigate("/servers/creative/players"));
  await screen.findByRole("heading", { name: "Playing now" });
  expect(screen.queryByRole("heading", { name: "Operators" })).toBeNull();
});

test("the menu of another list takes it away too, and its row shows that it runs", async () => {
  open("admin");
  const online = await section("Playing now");
  const link = within(online).getByRole("link", { name: "Mossfox" });
  fireEvent.contextMenu(link);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Take operator away" }));
  const { go } = held();
  await confirm();
  const row = link.closest("li")!;
  await waitFor(() => expect(row.dataset.beyStatus).toBe("loading"));
  // The button of the pane spins itself.
  expect(take().closest("li")!.dataset.beyStatus).toBeUndefined();
  await go();
  await waitFor(() => expect(survival().operators).toEqual([]));
  await waitFor(() => expect(row.dataset.beyStatus).toBeUndefined());
});

test("before the servers are there, only an admin has the pane among the shapes", async () => {
  for (const [as, shapes] of [["admin", 1], ["mira", 0]] as const) {
    dev!.setAnswers({ slow: true });
    open(as);
    await screen.findByRole("status", { name: "Loading servers" });
    expect([as, [...document.querySelectorAll(".board h2")].filter((h) => h.textContent === "Operators").length]).toEqual([as, shapes]);
    dev!.setAnswers({ slow: false });
    cleanup();
    useStore.setState({ session: null, servers: [], real: [], loaded: false });
  }
});

test("off with the reason while the server starts, stops or gets a backup back", async () => {
  open("admin");
  await section();
  for (const [patch, reason] of [
    [{ state: "starting" }, "Survival is starting. You can take operator away once it runs."],
    [{ state: "stopping" }, "Survival is stopping. You can take operator away once it is stopped."],
    [{ state: "offline", restoring: { id: "b", at: 1 } }, "A backup of Survival is being restored. You can take operator away after that."],
  ] as const) {
    change(patch);
    screen.getByText(reason);
    expect([isOff(take()), described(take()).includes(reason)]).toEqual([true, true]);
    fireEvent.click(take());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  }
  change({ state: "offline", restoring: null });
  expect(isOff(take())).toBe(false);
  change({ state: "starting", operators: [] });
  screen.getByText("Nobody is an operator.");
  expect(screen.queryByText(/You can take operator away/)).toBeNull();
});

test("it shows that it runs and cannot be pressed twice", async () => {
  open("admin");
  const pane = await section();
  const { spy, go } = held();
  fireEvent.click(take());
  await confirm();
  expect(take().getAttribute("aria-busy")).toBe("true");
  fireEvent.click(take());
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect([spy.mock.calls.length, names(pane), said()]).toEqual([1, ["Mossfox"], []]);
  await go();
  await within(pane).findByText("Nobody is an operator.");
});

test("a failure keeps the row, says so and offers to try again", async () => {
  open("admin");
  const pane = await section();
  dev!.setAnswers({ fail: true });
  fireEvent.click(take());
  await confirm();
  await waitFor(() => expect(said()).toEqual(["Mossfox is still an operator"]));
  expect([names(pane), take().getAttribute("aria-busy")]).not.toContain("true");
  dev!.setAnswers({ fail: false });
  await act(async () => getToasts()[0].action!());
  await within(pane).findByText("Nobody is an operator.");
});

test("each refusal says what helps, and Try again is there only when it can", async () => {
  open("admin");
  await section();
  const deop = vi.spyOn(api, "deop");
  const refuse = async (code: ConstructorParameters<typeof ApiError>[0], name = "Mossfox", meanwhile: object = {}) => {
    toast.clear();
    deop.mockImplementationOnce(async () => (change(meanwhile), Promise.reject(new ApiError(code))));
    fireEvent.click(screen.getByRole("button", { name: `Take operator away from ${name}` }));
    await confirm();
    await waitFor(() => expect(said().length).toBe(1));
    return [said()[0], getToasts()[0].actionLabel];
  };
  const still = "Mossfox is still an operator.";
  const AGAIN = "Try again";
  expect(await refuse("notTaken")).toEqual([`${still} Survival did not confirm it. You can also try it with /deop in the console.`, AGAIN]);
  expect(await refuse("busy")).toEqual([`${still} Something else is happening to Survival right now. Try again in a moment.`, AGAIN]);
  expect(await refuse("noLine")).toEqual([`${still} Specula has no connection to Survival right now. Try again in a moment.`, AGAIN]);
  expect(await refuse("late")).toEqual(["No answer about Mossfox. Check whether it worked.", AGAIN]);
  expect(await refuse("forbidden")).toEqual([`${still} Your role does not allow that any more.`, undefined]);
  expect(await refuse("unknown")).toEqual([`${still} Survival is gone, or you have no role there any more.`, undefined]);
  expect(await refuse("busy", "Mossfox", { state: "stopping" })).toEqual(["Survival is stopping. You can take operator away once it is stopped.", AGAIN]);
  change({ state: "online" });
  // It stopped while that was on its way, so nobody said that the list cannot be read.
  expect(await refuse("notTaken", "Mossfox", { state: "offline" })).toEqual([`${still} Survival did not confirm it. You can also try it with /deop in the console.`, AGAIN]);
  expect(await refuse("notTaken")).toEqual([`${still} Specula cannot read ops.json of Survival, so everything is as before.`, undefined]);
  const id = "00000000-0000-4000-8000-000000000001";
  change({ state: "online", operators: [id] });
  expect(await refuse("notTaken", id)).toEqual([`${id} is still an operator. Only an id is known here, and Survival needs the name. It works while the server is off.`, AGAIN]);
});

test("with another operator shown by an id nothing points to /deop, and nobody tries again by the name", async () => {
  open("admin");
  await section();
  const id = "00000000-0000-4000-8000-000000000001";
  const deop = vi.spyOn(api, "deop");
  const refuse = async (code: ConstructorParameters<typeof ApiError>[0], name: string, operators: string[]) => {
    toast.clear();
    change({ operators: ["Mossfox", id] });
    deop.mockImplementationOnce(async () => (change({ operators }), Promise.reject(new ApiError(code))));
    fireEvent.click(screen.getByRole("button", { name: `Take operator away from ${name}` }));
    await confirm();
    await waitFor(() => expect(said().length).toBe(1));
    return [said()[0], getToasts()[0].actionLabel];
  };
  expect(await refuse("notTaken", "Mossfox", ["Mossfox", id])).toEqual(["Mossfox is still an operator. Survival did not confirm it. It works while the server is off.", undefined]);
  // It worked: who is called Mossfox now is the other one.
  expect(await refuse("late", "Mossfox", ["mossfox"])).toEqual(["No answer about Mossfox. Check whether it worked.", undefined]);
  // Someone else took it away from Mossfox, and now the name stands there instead of the id.
  expect(await refuse("notTaken", id, ["mossfox"])).toEqual([`${id} is still an operator. Only an id is known here, and Survival needs the name. It works while the server is off.`, "Try again"]);
});

test("gone already when it is sent counts as done", async () => {
  open("admin");
  const pane = await section();
  fireEvent.click(take());
  const dialog = await question();
  // Someone else was faster, and the answer to this one is an error.
  await act(async () => void (await api.command("survival", "deop Mossfox")));
  vi.spyOn(api, "deop").mockRejectedValue(new Error("no"));
  await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Take away" })));
  await waitFor(() => expect(said()).toEqual(["Mossfox is no longer an operator"]));
  expect(names(pane)).toEqual([]);
});

test("op and deop in the console and the dev event change the pane live", async () => {
  open("admin");
  const pane = await section();
  await act(async () => void (await api.command("survival", "op tinkertom")));
  await waitFor(() => expect(names(pane)).toEqual(["Mossfox", "TinkerTom"]));
  const search = within(pane).getByLabelText("Search in Operators");
  fireEvent.change(search, { target: { value: "tink" } });
  expect(names(pane)).toEqual(["TinkerTom"]);
  fireEvent.change(search, { target: { value: "" } });
  await act(async () => void (await api.command("survival", "deop mossfox")));
  await waitFor(() => expect(names(pane)).toEqual(["TinkerTom"]));
  act(() => dev!.triggers.operator.run(survival()));
  await waitFor(() => expect(names(pane)).toEqual(["TinkerTom", "Eulenspiegel"]));
  act(() => dev!.triggers.operator.run(survival()));
  await waitFor(() => expect(names(pane)).toEqual(["TinkerTom"]));
  // The same one in another case is nobody new.
  await act(async () => void (await api.command("survival", "op eulenspiegel")));
  act(() => dev!.triggers.operator.run(survival()));
  await waitFor(() => expect(names(pane)).toEqual(["TinkerTom"]));
});

test("during maintenance the question says that they no longer get in", async () => {
  open("admin");
  await section();
  await act(async () => void (await api.startMaintenance("survival", { players: [], message: "" }, false)));
  await waitFor(() => expect(useStore.getState().real[0].maintenance).not.toBeNull());
  fireEvent.click(take());
  within(await question()).getByText(/During maintenance Mossfox then no longer gets in as an operator\./);
});

test("the question leaves that out for someone who still gets in, who is banned, or once maintenance is over", async () => {
  open("admin");
  await section();
  await act(() => api.startMaintenance("survival", { players: ["mossfox"], message: "" }, false));
  const asks = async (says: string) => {
    await waitFor(() => expect(useStore.getState().running).toEqual({}));
    fireEvent.click(take());
    const dialog = await question();
    expect(document.getElementById(dialog.getAttribute("aria-describedby")!)!.textContent).toBe(says);
    await act(async () => void fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" })));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  };
  const plain = "Only /op in the console gives it back.";
  await asks(plain);
  await act(() => api.startMaintenance("survival", { players: [] }, false));
  await asks(`${plain} During maintenance Mossfox then no longer gets in as an operator.`);
  await act(() => api.setMinecraftName("Mossfox"));
  await asks(plain);
  await act(() => api.setMinecraftName(null));
  await act(() => api.ban("survival", "Mossfox", "", null, null));
  await asks(plain);
  await act(() => api.unban("survival", "Mossfox"));
  const { maintenance } = api;
  vi.spyOn(api, "maintenance").mockImplementationOnce(async (id) => {
    const rules = await maintenance(id);
    await api.endMaintenance(id);
    return rules;
  });
  await asks(plain);
});

test("looking up who may join shows on the button, asks once, and a failure asks nothing", async () => {
  open("admin");
  await section();
  await act(() => api.startMaintenance("survival", { players: [], message: "" }, false));
  const { maintenance } = api;
  let go!: () => void;
  const wait = new Promise<void>((resolve) => (go = resolve));
  const read = vi.spyOn(api, "maintenance").mockImplementationOnce(async (id) => (await wait, maintenance(id)));
  fireEvent.click(take());
  fireEvent.click(take());
  expect([take().getAttribute("aria-busy"), read.mock.calls.length, screen.queryByRole("alertdialog")]).toEqual(["true", 1, null]);
  await act(async () => go());
  await act(async () => void fireEvent.click(within(await question()).getByRole("button", { name: "Cancel" })));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  read.mockRejectedValueOnce(new Error("no"));
  fireEvent.click(take());
  await waitFor(() => expect(said()).toEqual(["Mossfox is still an operator"]));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await act(async () => getToasts()[0].action!());
  await question();
});

test("the question goes when someone else signs in, and nothing is sent", async () => {
  open("admin");
  await section();
  const deop = vi.spyOn(api, "deop");
  fireEvent.click(take());
  await question();
  const { session, real } = useStore.getState();
  if (session?.status !== "signedIn") throw new Error("not signed in");
  act(() => startSession({ ...session, account: { ...session.account, id: "someone" } }));
  act(() => useStore.setState({ real, servers: real, loaded: true }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(deop).not.toHaveBeenCalled();
});

test("the player's page has the fact and the button, and keeps the focus when both leave", async () => {
  open("admin", "/players/Mossfox");
  const heading = await screen.findByRole("heading", { level: 1, name: "Mossfox" });
  expect(screen.getByText("Operator in the game", { selector: "dt" }).nextElementSibling!.textContent).toBe("Yes");
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Take operator away" });
  button.focus();
  fireEvent.click(button);
  await confirm();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Take operator away" })).toBeNull());
  expect(screen.queryByText("Operator in the game")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(heading));
});

test("the player's page says why the button is off, and follows the console", async () => {
  open("admin", "/players/Mossfox");
  await screen.findByRole("heading", { level: 1, name: "Mossfox" });
  change({ state: "starting" });
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Take operator away" });
  expect([isOff(button), described(button)]).toEqual([true, "Survival is starting. You can take operator away once it runs."]);
  change({ state: "online" });
  expect([isOff(button), screen.queryByText(/Survival is starting/)]).toEqual([false, null]);
  await act(async () => void (await api.command("survival", "deop Mossfox")));
  await waitFor(() => expect(screen.queryByText("Operator in the game")).toBeNull());
  await act(async () => void (await api.command("survival", "op Mossfox")));
  await screen.findByText("Operator in the game");
});

test("the page of someone who is shown by an id says why they cannot be banned, beside why they stay an operator", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const info = (await api.player("survival", "Mossfox"))!;
  vi.spyOn(api, "player").mockResolvedValue({ ...info, name: id });
  open("admin", `/players/${id}`);
  await screen.findByRole("heading", { level: 1, name: id });
  const ban = screen.getByRole<HTMLButtonElement>("button", { name: "Ban" });
  const why = "Only an id is known here. A ban needs the name.";
  expect([isOff(ban), described(ban)]).toEqual([true, why]);
  change({ operators: [id], state: "starting" });
  expect(described(screen.getByRole<HTMLButtonElement>("button", { name: "Take operator away" }))).toBe("Survival is starting. You can take operator away once it runs.");
  expect(described(ban)).toBe(why);
});

test("an operator nobody else knows has a page with nothing to forget, and it goes with the operator", async () => {
  open("admin");
  const pane = await section();
  act(() => dev!.triggers.operator.run(survival()));
  fireEvent.click(await within(pane).findByRole("link", { name: "Eulenspiegel" }));
  await screen.findByRole("heading", { level: 1, name: "Eulenspiegel" });
  screen.getByText("Specula has nothing to delete. Minecraft itself keeps who is an operator.");
  expect(isOff(screen.getByRole("button", { name: "Forget this player" }))).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Take operator away" }));
  await confirm();
  await screen.findByRole("heading", { level: 1, name: "Nothing left to show about Eulenspiegel" });
});

test("an open page comes and goes with an operator from outside", async () => {
  open("admin", "/players/Eulenspiegel");
  await screen.findByRole("heading", { level: 1, name: "Nobody by that name was here" });
  act(() => dev!.triggers.operator.run(survival()));
  await screen.findByRole("heading", { level: 1, name: "Eulenspiegel" });
  act(() => dev!.triggers.operator.run(survival()));
  await screen.findByRole("heading", { level: 1, name: "Nothing left to show about Eulenspiegel" });
});

test("a forgotten operator who is banned too: the text beside the button names both", async () => {
  open("admin", "/players/Eulenspiegel");
  await screen.findByRole("heading", { level: 1, name: "Nobody by that name was here" });
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
  await act(async () => {
    dev!.triggers.operator.run(survival());
    await api.ban("survival", "Eulenspiegel", "", null);
    await api.forgetPlayer("Eulenspiegel");
  });
  await screen.findByText("Only the ban is left. It goes when it ends. Minecraft itself keeps who is an operator.");
  expect(survival().operators).toContain("Eulenspiegel");
});

test("the loading look of a player's page keeps the place of the button and the fact, for an admin only", async () => {
  for (const [as, there] of [["admin", 1], ["mira", 0]] as const) {
    open(as);
    const online = await section("Playing now");
    const player = vi.spyOn(api, "player").mockReturnValue(new Promise(() => {}));
    fireEvent.click(within(online).getByRole("link", { name: "Mossfox" }));
    await screen.findByRole("status", { name: "Loading the player" });
    const look = document.querySelector(".playerPage.loadingLook")!;
    const count = (selector: string, text: string) => [...look.querySelectorAll(selector)].filter((one) => one.textContent === text).length;
    expect([as, count("button", "Take operator away"), count("dt", "Operator in the game")]).toEqual([as, there, there]);
    player.mockRestore();
    cleanup();
    useStore.setState({ session: null, servers: [], real: [], loaded: false });
  }
});

test.each(["someone else signs in", "another page opens"])("%s while it looks up who may join: nothing is asked", async (what) => {
  open("admin");
  await section();
  await act(() => api.startMaintenance("survival", { players: [], message: "" }, false));
  const { maintenance } = api;
  let go!: () => void;
  const wait = new Promise<void>((resolve) => (go = resolve));
  vi.spyOn(api, "maintenance").mockImplementationOnce(async (id) => (await wait, maintenance(id)));
  fireEvent.click(take());
  const before = location.pathname;
  if (what === "another page opens") history.pushState(null, "", "/servers");
  else {
    const { session, real } = useStore.getState();
    if (session?.status !== "signedIn") throw new Error("not signed in");
    act(() => startSession({ ...session, account: { ...session.account, id: "someone" } }));
    act(() => useStore.setState({ real, servers: real, loaded: true }));
  }
  await act(async () => go());
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  history.replaceState(null, "", before);
  expect([screen.queryByRole("alertdialog"), said()]).toEqual([null, []]);
});
