import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, ApiError, dev } from "../api";
import i18n from "../i18n";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Keeps every call of one function waiting until the test lets it through or fails it. */
function hold(name: "invite" | "requestJoin") {
  const real = api[name] as (...args: unknown[]) => Promise<unknown>;
  const calls: { pass: () => void; fail: () => void }[] = [];
  const spy = vi.spyOn(api, name).mockImplementation(((...args: unknown[]) => new Promise((resolve, reject) => calls.push({ pass: () => resolve(real(...args)), fail: () => reject(new Error("no")) }))) as never);
  // The sample takes its time, so the answer is waited for.
  return {
    spy,
    pass: (i = 0) => act(async () => calls[i].pass()),
    fail: (i = 0) => act(async () => calls[i].fail()),
  };
}
const open = () => render(<MemoryRouter initialEntries={[`/join/${dev!.invite("fresh", "survival")}`]}><App /></MemoryRouter>);
const button = (name: string) => screen.getByRole("button", { name });

test("the link has a spinner, a failed look that tries again, and then the form", async () => {
  const invite = hold("invite");
  open();
  screen.getByText("Checking your link");
  await invite.fail();
  screen.getByRole("heading", { name: "Join a server" });
  fireEvent.click(button("Try again"));
  expect(button("Try again").getAttribute("aria-busy")).toBe("true");
  await invite.pass(1);
  await screen.findByRole("heading", { name: "Join Survival" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a name typed in Discord stands in the field, can be changed or cleared, and nothing is sent before Send", async () => {
  const real = api.invite;
  vi.spyOn(api, "invite").mockImplementation(async (token) => ({ ...(await real(token)), player: "Mossfox" }) as Awaited<ReturnType<typeof real>>);
  const send = vi.spyOn(api, "requestJoin");
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  expect([field.value, document.activeElement, field.getAttribute("aria-invalid"), send.mock.calls]).toEqual(["Mossfox", field, null, []]);
  fireEvent.change(field, { target: { value: "" } });
  expect(field.value).toBe("");
  fireEvent.submit(field.form!);
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
  expect(send.mock.calls.map(([, name]) => name)).toEqual(["Waldkauz"]);
});

test("a banned name is refused at its field without a reason, and the same link takes another name", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  fireEvent.change(field, { target: { value: "xx_griefer_xx" } });
  fireEvent.submit(field.form!);
  const said = await screen.findByText("You cannot ask to join this server with this name", undefined, { timeout: 3000 });
  expect(field.getAttribute("aria-describedby")).toContain(said.closest("[id]")!.id);
  expect([document.activeElement, field.getAttribute("aria-invalid")]).toEqual([field, "true"]);
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
});

test("a name nobody has in Minecraft is said at its field, and the form stays", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  fireEvent.change(field, { target: { value: "Nobody" } });
  fireEvent.submit(field.form!);
  const said = await screen.findByText("There is no Minecraft account called Nobody", undefined, { timeout: 3000 });
  expect(field.getAttribute("aria-describedby")).toContain(said.closest("[id]")!.id);
  expect([document.activeElement, field.readOnly]).toEqual([field, false]);
  expect(screen.queryByText("Could not reach Specula. Try again.")).toBeNull();
});

test("the request goes once, keeps what was typed when it fails, and says sent only with the answer", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  const send = hold("requestJoin");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  fireEvent.submit(field.form!);
  expect(send.spy).toHaveBeenCalledOnce();
  expect(button("Send request").getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByRole("heading", { name: "Request sent" })).toBeNull();
  await send.fail();
  screen.getByText("Could not reach Specula. Try again.");
  expect([field.value, button("Send request").getAttribute("aria-busy")]).toEqual(["Waldkauz", null]);
  fireEvent.submit(field.form!);
  await send.pass(1);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
});

test("an address pasted twice is a link that is over, not the page to sign in", async () => {
  const address = `localhost/join/${dev!.invite("fresh", "survival")}`;
  render(<MemoryRouter initialEntries={[`/join/${address.split("/").at(-1)}http://${address}`]}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "This link has run out" }, { timeout: 3000 });
});

test("a link of the team says nothing about Discord or a countdown of days, and makes a request or a whitelist entry", async () => {
  const survival = () => dev!.servers()[0];
  dev!.joinLook("survival", "side");
  for (const [kind, button, heading, next] of [["asks", "Ask to join", "Request sent", "Someone from the team answers your request."], ["direct", "Join", "You are on the whitelist", "After this you are on the whitelist right away."]] as const) {
    render(<MemoryRouter initialEntries={[`/join/${dev!.link(kind, "survival")}`]}><App /></MemoryRouter>);
    const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
    // Own texts stay, but none that wants a Discord name.
    screen.getByRole("heading", { name: "Come build with us" });
    screen.getByText("Who are you in Minecraft?");
    screen.getByText(next);
    expect([screen.queryByRole("timer"), screen.queryAllByRole("textbox").length]).toEqual([null, kind === "asks" ? 2 : 1]);
    screen.getByRole("button", { name: button });
    fireEvent.change(field, { target: { value: `Vogel_${kind}` } });
    fireEvent.submit(field.form!);
    await screen.findByRole("heading", { name: heading }, { timeout: 3000 });
    expect(document.body.textContent).not.toMatch(/discord|@|null/i);
    screen.getByText(`Vogel_${kind}`);
    cleanup();
  }
  expect([survival().requests[0].name, survival().whitelist[0]]).toEqual(["Vogel_asks", "Vogel_direct"]);
  render(<MemoryRouter initialEntries={[`/join/${dev!.link("usedUp", "survival")}`]}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "This link was already used" });
  screen.getByText("Ask whoever gave it to you for a new one. If it came from Discord, type /whitelist there again.");
});

test("a team link refuses a banned or listed name at its field, and says so when too many ask", async () => {
  for (const [kind, refused] of [["asks", "You cannot ask to join this server with this name"], ["direct", "You cannot join this server with this name"]] as const) {
    render(<MemoryRouter initialEntries={[`/join/${dev!.link(kind, "survival")}`]}><App /></MemoryRouter>);
    const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
    const send = (value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.submit(field.form!);
    };
    send("XX_Griefer_xx");
    await screen.findByText(refused, {}, { timeout: 3000 });
    send("mossfox");
    await screen.findByText("mossfox is already on the whitelist", {}, { timeout: 3000 });
    expect(document.activeElement).toBe(field);
    if (kind === "asks") {
      const { triggers, servers } = dev!;
      act(() => {
        while (servers()[0].requests.length < 100) triggers.requestLink.run(servers()[0]);
      });
      send("Wandervogel");
      await screen.findByText("That does not work right now. Try again later.", {}, { timeout: 3000 });
      expect(field.value).toBe("Wandervogel");
    }
    cleanup();
  }
});

test("a team link that runs out while its page is open says so only with the answer, and where to get another", async () => {
  render(<MemoryRouter initialEntries={[`/join/${dev!.link("asks", "survival")}`]}><App /></MemoryRouter>);
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  await act(() => new Promise((resolve) => setTimeout(resolve, 1300)));
  expect(field.isConnected).toBe(true);
  vi.spyOn(api, "requestJoin").mockResolvedValueOnce("expired");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "This link has run out" });
  screen.getByText("Ask whoever gave it to you for a new one.");
  expect(document.body.textContent).not.toMatch(/discord/i);
});

test("Mojang is down or too many calls came from here: said above the form, which keeps what was typed", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  fireEvent.change(field, { target: { value: "MojangDown" } });
  fireEvent.submit(field.form!);
  await screen.findByText("That does not work right now. Try again later.", undefined, { timeout: 3000 });
  expect(field.value).toBe("MojangDown");
  vi.spyOn(api, "requestJoin").mockRejectedValueOnce(new ApiError("wait"));
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  await screen.findByText("That does not work right now. Try again later.");
  expect([field.value, screen.queryByText("Could not reach Specula. Try again.")]).toEqual(["Waldkauz", null]);
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
});

const visit = (token: string) => render(<MemoryRouter initialEntries={[`/join/${token}`]}><App /></MemoryRouter>);
const requests = () => dev!.servers()[0].requests;
/** What a control is described by, its error too. */
const said = (field: HTMLElement) => field.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");

test("a required note says so, an empty one is refused at its field, and what was typed goes on", async () => {
  visit(dev!.link("note", "survival"));
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  const note = screen.getByLabelText<HTMLTextAreaElement>("Anything we should know?");
  expect([note.required, said(note)]).toEqual([true, expect.stringContaining("Required, for example who told you about us")]);
  const send = vi.spyOn(api, "requestJoin");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  for (const nothing of ["", "  \n ", "\u200b", "\u0007"]) {
    fireEvent.change(note, { target: { value: nothing } });
    expect(note.getAttribute("aria-invalid")).not.toBe("true");
    field.focus();
    fireEvent.submit(field.form!);
    expect([document.activeElement, note.getAttribute("aria-invalid"), field.value, note.value]).toEqual([note, "true", "Waldkauz", nothing]);
    expect(said(note)).toContain("Write a note here, it is required");
  }
  // Both wrong: the first one gets the focus, both say so.
  fireEvent.change(field, { target: { value: "no name" } });
  fireEvent.submit(field.form!);
  expect([document.activeElement, field.getAttribute("aria-invalid"), note.getAttribute("aria-invalid")]).toEqual([field, "true", "true"]);
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.change(note, { target: { value: "Mossfox sent me" } });
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
  expect(requests()[0]).toMatchObject({ name: "Waldkauz", note: "Mossfox sent me" });
});

test("below the server's own question it says required or optional too", async () => {
  dev!.joinLook("survival", "side");
  for (const [note, word] of [["optional", "Optional"], ["required", "Required"]] as const) {
    dev!.askNote("survival", note);
    visit(dev!.invite("fresh", "survival"));
    expect(said(await screen.findByLabelText("What do you like to build?"))).toContain(word);
    cleanup();
  }
});

test("a note that became required while the page is open: the field shows with the answer, and nothing is lost", async () => {
  for (const before of ["off", "optional"] as const) {
    dev!.askNote("survival", before);
    visit(dev!.invite("fresh", "survival"));
    const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
    expect(screen.queryByLabelText("Anything we should know?") === null).toBe(before === "off");
    dev!.askNote("survival", "required");
    fireEvent.change(field, { target: { value: `Vogel_${before}` } });
    fireEvent.submit(field.form!);
    await screen.findByText("Write a note here, it is required", undefined, { timeout: 3000 });
    const note = screen.getByLabelText("Anything we should know?");
    expect([document.activeElement, field.value, button("Send request").getAttribute("aria-busy")]).toEqual([note, `Vogel_${before}`, null]);
    fireEvent.change(note, { target: { value: "Hi" } });
    fireEvent.submit(field.form!);
    await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
    expect(requests()[0]).toMatchObject({ name: `Vogel_${before}`, note: "Hi" });
    cleanup();
  }
});

test("a note that is not required any more while the page is open: an empty one goes through", async () => {
  for (const after of ["optional", "off"] as const) {
    dev!.askNote("survival", "required");
    visit(dev!.invite("fresh", "survival"));
    const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Anything we should know?").required).toBe(true);
    dev!.askNote("survival", after);
    fireEvent.change(field, { target: { value: `Vogel_${after}` } });
    fireEvent.submit(field.form!);
    await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
    expect(requests()[0]).toMatchObject({ name: `Vogel_${after}`, note: undefined });
    cleanup();
  }
});

test("a refused name says nothing about a note that is not required any more", async () => {
  dev!.askNote("survival", "required");
  visit(dev!.invite("fresh", "survival"));
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  const note = screen.getByLabelText<HTMLTextAreaElement>("Anything we should know?");
  fireEvent.change(field, { target: { value: "mossfox" } });
  fireEvent.submit(field.form!);
  await screen.findByText("Write a note here, it is required", undefined, { timeout: 3000 });
  dev!.askNote("survival", "optional");
  fireEvent.submit(field.form!);
  await screen.findByText("mossfox is already on the whitelist", undefined, { timeout: 3000 });
  expect([document.activeElement, field.getAttribute("aria-invalid"), note.getAttribute("aria-invalid")]).toEqual([field, "true", null]);
});

test("nobody can write into the fields while they are sent, and after the answer they can", async () => {
  visit(dev!.invite("fresh", "survival"));
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  const note = screen.getByLabelText<HTMLTextAreaElement>("Anything we should know?");
  dev!.askNote("survival", "required");
  const send = hold("requestJoin");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  expect([field.readOnly, note.readOnly]).toEqual([true, true]);
  await send.pass();
  await screen.findByText("Write a note here, it is required", undefined, { timeout: 3000 });
  expect([field.readOnly, note.readOnly, document.activeElement]).toEqual([false, false, note]);
});

test("the dev tools' invite with a required note leaves the server's own value alone", async () => {
  visit(dev!.invite("note", "survival"));
  expect((await screen.findByLabelText<HTMLTextAreaElement>("Anything we should know?")).required).toBe(true);
  expect(dev!.servers()[0].joinNote).toBe("optional");
});
