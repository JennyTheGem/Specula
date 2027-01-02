import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Server } from "../api";
import i18n from "../i18n";
import { getToasts, toast } from "./beyond/primitives/toast/toastQueue";
import InviteLinks from "./InviteLinks";

vi.mock("../api/devSource", () => ({ isSample: false, pickReal() {} }));
beforeEach(() => void vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
afterEach(() => {
  cleanup();
  for (const { id } of getToasts()) toast.dismiss(id);
  vi.unstubAllGlobals();
});

test("on the real backend both kinds are offered, and what is sent is right", async () => {
  await i18n.changeLanguage("en");
  const send = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: "l1", address: "https://specula.example.org/join/abc" })));
  vi.stubGlobal("fetch", send);
  render(<InviteLinks server={{ id: "one", joinNote: "required" } as Server} links={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "Invite links" }));
  expect(screen.getByRole("radio", { name: "Asks first" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Make link" }));
  expect(await screen.findByDisplayValue("https://specula.example.org/join/abc")).toBeTruthy();
  const sent = () => {
    const [address, init] = send.mock.lastCall!;
    return [address, init?.method, JSON.parse(String(init?.body))];
  };
  const plan = { name: "", lasts: 7 * 86_400_000, uses: 1, direct: false, note: "required" };
  expect(sent()).toEqual(["/api/servers/one/links", "POST", plan]);

  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(screen.getByRole("radio", { name: "Joins at once" }));
  fireEvent.click(screen.getByRole("button", { name: "Make link" }));
  await screen.findByDisplayValue("https://specula.example.org/join/abc");
  expect(sent()).toEqual(["/api/servers/one/links", "POST", { ...plan, direct: true, note: "off" }]);
});

test.each([["full", 409, undefined], ["linksOff", 409, undefined], ["failed", 500, "Try again"]])("refused with %s, making or ending a link offers only what can help", async (error, status, button) => {
  await i18n.changeLanguage("en");
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error }), { status })));
  const link = { id: "l1", name: "", by: "mira", at: 0, until: null, uses: null, used: 0, direct: false, note: "off" } as const;
  render(<InviteLinks server={{ id: "one" } as Server} links={[link]} />);
  fireEvent.click(screen.getByRole("button", { name: /^Invite links/ }));
  for (const [name, message] of [["Make link", "The link was not made"], [/^End link/, "The link was not ended"]] as const) {
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(getToasts().map((one) => [one.message, one.actionLabel])).toContainEqual([message, button]));
  }
});
