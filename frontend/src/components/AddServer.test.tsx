import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev, type Server, type ServerSettings, type SetupInfo } from "../api";
import App from "../App";
import i18n from "../i18n";
import { firstValues } from "../newServer";
import { useStore } from "../store";
import { toast } from "./beyond/primitives/toast";
import { getToasts } from "./beyond/primitives/toast/toastQueue";
import { LimitFields } from "./GeneralSettings";
import { MemoryField } from "./ServerFields";
import RemoveSection from "./settings/RemoveSection";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Signs in to the sample and opens a page. */
async function open(name: string, path = "/servers") {
  localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin: name === "admin", typedAt: Date.now() }));
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
  await screen.findByRole("heading", { level: 1 });
}
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

test("a new server gets at least the memory it needs", async () => {
  await open("admin");
  await press("Add server");
  expect((await screen.findByRole("slider", { name: "Memory limit" })).getAttribute("aria-valuemin")).toBe("2");
});

test.each([[14, false], [15, true], [17, true]])("on a machine with 16 GB servers with %i GB together warn: %s, since Specula and the system need 1.5 GB", (planned, warns) => {
  render(<MemoryField host={{ hostMemory: 16, serverMemory: 14 } as SetupInfo} value={4} others={planned - 4} onChange={() => {}} />);
  expect(screen.queryByText(/^Together the servers may use more memory/) !== null).toBe(warns);
});

test("a machine sold with 4 GB has room for one server with 2 GB, which it starts with, without a warning", async () => {
  const info = await api.setupInfo();
  const first = (serverMemory: number) => firstValues({ ...info, serverMemory }).memory;
  expect([14, 4, 3, 2, 0].map(first)).toEqual([4, 4, 3, 2, 2]);
  render(<MemoryField host={{ hostMemory: 3, serverMemory: 2 } as SetupInfo} value={first(2)} others={0} onChange={() => {}} />);
  expect(screen.queryByText(/^Together the servers may use more memory/)).toBeNull();
});

test("more memory that waits for a restart counts in both warnings", async () => {
  const warns = () => screen.queryByText(/^Together the servers may use more memory/) !== null;
  await open("admin", "/servers/creative/settings");
  await screen.findByText("15 of 16 GB planned");
  const { saveSettings } = api;
  await act(async () => void (await saveSettings("modded", { general: { memory: 2 } })));
  await screen.findByText("11 of 16 GB planned");
  expect(warns()).toBe(false);
  await act(async () => void (await saveSettings("survival", { general: { memory: 10 } })));
  expect(useStore.getState().servers.find(({ id }) => id === "survival")?.memory).toMatchObject({ limit: 6, saved: 10 });
  await screen.findByText("15 of 16 GB planned");
  expect(warns()).toBe(true);
  cleanup();
  await open("admin");
  await press("Add server");
  await screen.findByText("19 of 16 GB planned");
  expect(warns()).toBe(true);
});

test("more memory than the machine has by now is shown as what is saved, and the first step gets back to what there is", () => {
  const onChange = vi.fn();
  render(<MemoryField host={{ hostMemory: 16, serverMemory: 14 } as SetupInfo} value={50} others={0} onChange={onChange} />);
  const slider = screen.getByRole("slider");
  expect(slider.getAttribute("aria-valuetext")).toBe("50 GB");
  fireEvent.keyDown(slider, { key: "ArrowLeft" });
  expect(onChange).toHaveBeenLastCalledWith(15);
});

test("more cores than the machine has by now are still shown as what is saved", () => {
  useStore.setState({ session: { status: "signedIn", account: { id: "x", name: "admin", ownPassword: true, admin: true } } as never });
  const general = { memory: 4, cpu: 6 } as ServerSettings["general"];
  render(<LimitFields server={{ id: "one" } as Server} host={{ hostMemory: 16, hostCores: 4 } as SetupInfo} saved={general} values={general} errors={{}} onChange={() => {}} />);
  expect(screen.getByRole("combobox", { name: "CPU limit" }).textContent).toBe("6 cores");
});

const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
const said = () => getToasts().map(({ message }) => message);

test("a name someone else took meanwhile is said at the field, a full range in a message, and the form stays", async () => {
  await open("admin");
  await press("Add server");
  await screen.findByRole("textbox", { name: "Name" });
  fireEvent.change(name(), { target: { value: "Sky" } });
  const add = vi.spyOn(api, "addServer").mockRejectedValue(new ApiError("taken"));
  const send = () => act(async () => void fireEvent.submit(name().closest("form")!));
  await send();
  await screen.findByText("Another server has this name");
  expect(said()).toEqual([]);
  add.mockRejectedValue(new ApiError("portsFull"));
  await send();
  await vi.waitFor(() => expect(said()).toEqual([expect.stringMatching(/^Every port for Minecraft servers is taken\. .+ SERVER_PORTS/)]));
  expect(name().value).toBe("Sky");
});

test.each([
  ["running", "Creative is still running. Stop it first."],
  ["busy", "Something else is happening to Creative right now. Try again in a moment."],
  ["noDocker", "Docker does not answer, so Creative could still be running. It was not removed."],
  ["unknown", "This server does not exist"],
  ["failed", "Creative was not removed. Try again."],
] as const)("a removal that fails with %s says why", async (code, text) => {
  await open("admin");
  vi.spyOn(api, "removeServer").mockRejectedValue(new ApiError(code));
  fireEvent.click(await screen.findByRole("button", { name: "Remove Creative" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove server" }));
  await vi.waitFor(() => expect(said()).toEqual([text]));
});

test("the settings have the way to remove a server also where the general ones are not there", async () => {
  const { join, discord } = await api.settings("creative");
  vi.spyOn(api, "settings").mockResolvedValue({ join, discord } as ServerSettings);
  const remove = vi.spyOn(api, "removeServer").mockResolvedValue();
  await open("admin", "/servers/creative/settings");
  fireEvent.click(await screen.findByRole("button", { name: "Remove server" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove server" }));
  await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("creative"));
});

test("without the general settings an admin of one server still gets no way to remove it", async () => {
  const { join, discord } = await api.settings("survival");
  vi.spyOn(api, "settings").mockResolvedValue({ join, discord } as ServerSettings);
  await open("nora", "/servers/survival/settings");
  await screen.findByRole("link", { name: "Backups" });
  expect(screen.queryByText("Remove server")).toBeNull();
});

test("only overall admins see a way to add or remove, an admin of one server does not", async () => {
  await open("admin");
  await screen.findByRole("button", { name: "Remove Creative" });
  await api.changeAccount("a2", { servers: { creative: "admin" } });
  cleanup();
  for (const [who, manages] of [["mira", true], ["jonas", false]] as const) {
    useStore.setState({ session: null, servers: [], real: [], loaded: false });
    await open(who);
    await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
    expect(screen.queryByRole("button", { name: "Add server" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /remove/i })).toEqual([]);
    if (manages) {
      fireEvent.contextMenu(screen.getAllByText("Creative").at(-1)!);
      await screen.findByRole("menuitem", { name: "Copy address" });
      expect(screen.queryByRole("menuitem", { name: "Remove server" })).toBeNull();
      cleanup();
      const [server] = useStore.getState().servers;
      const { container } = render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <RemoveSection server={server} /> }])} useTransitions={false} />);
      expect(container.textContent).toBe("");
      await expect(api.removeServer("creative")).rejects.toThrow("Not allowed");
    }
    cleanup();
  }
});
