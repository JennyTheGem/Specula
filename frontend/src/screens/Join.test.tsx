import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev, type Invite } from "../api";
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
      await screen.findByText("There are too many open requests right now. Try again later.", {}, { timeout: 3000 });
      expect(field.value).toBe("Wandervogel");
    }
    cleanup();
  }
});

test("a team link that runs out while its page is open says so only with the answer, and where to get another", async () => {
  const real = api.invite;
  vi.spyOn(api, "invite").mockImplementation(async (token) => ({ ...((await real(token)) as Extract<Invite, { status: "open" }>), expiresIn: 500 }));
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

test("too many open requests: said above the form, which keeps what was typed", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  vi.spyOn(api, "requestJoin").mockResolvedValueOnce("later");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  await screen.findByText("There are too many open requests right now. Try again later.");
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
});
