import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import { createSampleDev, lookOf } from "./sampleDev";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { own, typed } from "./testOwn";
import type { Account, Api, ServerEvent } from "./types";

const MINUTE = 60_000;
const KEY = "specula-sample-session";
const access = { admin: false, servers: {} };
/** The password was typed just now. */
const as = (name: string, more: object = {}) => localStorage.setItem(KEY, JSON.stringify({ name, admin: true, typedAt: Date.now(), ...more }));

// @ts-expect-error An owner without admin rights cannot be written.
export const impossible: Account = { id: "a1", name: "owner", admin: false, servers: {}, ownPassword: true, owner: true };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as("owner");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(1000)]))[0];
  /** Everyone who is the owner. Asked as someone who may read the list. */
  const owners = async () => {
    const before = localStorage.getItem(KEY)!;
    as("admin");
    const all = await api.accounts();
    localStorage.setItem(KEY, before);
    return all.filter((a) => a.owner).map((a) => [a.name, a.admin]);
  };
  const refused = async (work: Promise<unknown>, message: string) => {
    expect(await settle(work)).toMatchObject({ message });
    expect(await owners()).toEqual([["owner", true]]);
  };
  /** An admin who has chosen their own password, so they can become the owner. */
  const addAdmin = async (name: string) => {
    const before = localStorage.getItem(KEY)!;
    await settle(api.addAccount({ ...access, admin: true, name, password: "long enough" }));
    as(name);
    await settle(own(api).changePassword("long enough", "another long one"));
    localStorage.setItem(KEY, before);
    return (await api.accounts()).find((a) => a.name === name)!.id;
  };
  return { api, hands, settle, owners, refused, addAdmin };
}

test("another admin can do nothing to the owner's account", async () => {
  const { api, refused } = setup();
  const sessions = (await api.sessions()).length;
  const all = JSON.stringify(await api.accounts());
  const deeds = async () => (await api.activity({ groups: ["accounts"], person: "admin" })).entries.map((e) => e.id);
  const before = await deeds();
  const events: ServerEvent[] = [];
  api.connect((e) => events.push(e));
  as("admin");
  const no = "Not the owner's account";
  await refused(api.changeAccount("a1", access), no);
  await refused(api.changeAccount("a1", { ...access, admin: true, password: "long enough" }), no);
  await refused(api.changeAccount("a1", { ...access, admin: true }), no);
  await refused(api.removeAccount("a1"), no);
  expect(JSON.stringify(await api.accounts())).toBe(all);
  as("owner");
  expect(await api.sessions()).toHaveLength(sessions);
  expect(events.filter((e) => e.type === "ended" || e.type === "removed")).toEqual([]);
  expect(await deeds()).toEqual(before);
});

test("admins still manage each other, and the owner them", async () => {
  const { api, settle } = setup();
  await settle(api.addAccount({ ...access, admin: true, name: "nils", password: "long enough" }));
  as("admin");
  expect(await settle(api.changeAccount("a8", access))).toBeUndefined();
  as("owner");
  expect(await settle(api.changeAccount("a4", { ...access, password: "long enough" }))).toBeUndefined();
  expect(await settle(api.removeAccount("a4"))).toBeUndefined();
});

test("the owner's own name, role and account stay, the own password can change", async () => {
  const { api, settle, refused } = setup();
  await refused(api.changeAccount("a1", access), "Not your own account");
  await refused(api.removeAccount("a1"), "Not your own account");
  expect(await settle(own(api).changePassword("old password", "long enough"))).toBeGreaterThan(0);
});

test("an owner field from the page is dropped, in a new account and in a change", async () => {
  const { api, settle, owners } = setup();
  const sneaky = { admin: true, servers: {}, owner: true, id: "a1" };
  for (const who of ["admin", "owner"]) {
    as(who);
    await settle(api.addAccount({ ...sneaky, name: `new-${who}`, password: "long enough" }));
    await settle(api.changeAccount("a2", { ...sneaky, servers: { survival: who === "admin" ? "helper" : "moderator" } }));
    expect(await owners()).toEqual([["owner", true]]);
  }
  as("mira");
  expect(await api.session()).toMatchObject({ account: { id: "a2", admin: true } });
  expect(await api.session()).not.toHaveProperty("account.owner");
});

test("handing over makes one the main owner and the other another owner, in every open page of both", async () => {
  const { api, settle, owners } = setup();
  const listen = (name: string) => {
    as(name);
    const events: string[] = [];
    api.connect((e) => void ((e.type === "owner" && events.push(e.id)) || (e.type === "ended" && events.push("ended"))));
    return events;
  };
  // Every start says who the owner is, so a page that was away knows it too.
  expect([listen("owner"), listen("admin"), listen("mira")]).toEqual([["a1"], ["a1"], []]);
  const pages = [listen("owner"), listen("owner"), listen("admin"), listen("admin")];
  const mira = listen("mira");
  as("owner");
  expect(await api.session()).toMatchObject({ account: { id: "a1", owner: true } });
  expect(await settle(api.handOver("a4", typed("long enough")))).toBe(10 * MINUTE);
  expect(pages).toEqual(pages.map(() => ["a1", "a4"]));
  expect(listen("owner")).toEqual(["a4"]);
  as("owner");
  expect(mira).toEqual([]);
  expect(await owners()).toEqual([["admin", true]]);
  // Still signed in, as another owner.
  expect(await api.session()).toMatchObject({ status: "signedIn", account: { id: "a1", admin: true, coOwner: true } });
  expect(await api.session()).not.toHaveProperty("account.owner");
  expect((await api.activity({})).entries[0]).toMatchObject({ kind: "handedOver", by: { name: "owner" }, account: "admin" });

  // The protection went along.
  expect(await settle(api.removeAccount("a4"))).toMatchObject({ message: "Not the owner's account" });
  expect(await settle(api.handOver("a1", typed("long enough")))).toMatchObject({ message: "Not allowed" });
  as("admin");
  expect(await settle(api.handOver("a1", typed("long enough")))).toBe(10 * MINUTE);
  expect(await owners()).toEqual([["owner", true]]);
});

test("only the owner hands over, and only to another admin that is there", async () => {
  const { api, hands, refused } = setup();
  for (const id of ["a2", "a3", "a1", "a99", "__proto__", "constructor", "toString", ""]) {
    const message = id === "a1" ? "Not your own account" : id === "a2" || id === "a3" ? "Only an admin can become the owner" : "This account does not exist";
    // Who it goes to comes before the password.
    for (const password of ["long enough", "wrong"]) await refused(api.handOver(id, typed(password)), message);
  }
  for (const who of ["admin", "mira", "jonas"]) for (const id of ["a1", "a4", "a2"]) {
    as(who);
    for (const password of ["long enough", "wrong"]) await refused(api.handOver(id, typed(password)), "Not allowed");
  }
  hands.saveSession("");
  await refused(api.handOver("a4", typed("long enough")), "signedOut");
  as("owner");
  expect((await api.activity({})).entries.filter((e) => e.kind === "handedOver")).toEqual([]);
});

test("handing over needs the right password every time, also right after it was typed", async () => {
  const { api, hands, settle, owners } = setup();
  const marks = async () => (await api.activity({})).entries.filter((e) => e.kind === "handedOver").length;
  await settle(own(api).confirmPassword("long enough"));
  expect(hands.session()).toMatchObject({ confirmedFor: expect.toSatisfy((left: number) => left > 9 * MINUTE) });
  for (const password of ["wrong", ""]) expect(await settle(api.handOver("a4", typed(password))), password).toBeNull();
  // @ts-expect-error Without one it is wrong too.
  expect(await settle(api.handOver("a4", { code: null }))).toBeNull();
  expect(await owners()).toEqual([["owner", true]]);
  expect(await marks()).toBe(0);
  // It is the only thing asked, however long ago the last one was typed. Then it counts as typed.
  hands.expirePassword();
  expect(await settle(api.handOver("a4", typed("long enough")))).toBe(10 * MINUTE);
  expect(await owners()).toEqual([["admin", true]]);
  expect(await marks()).toBe(1);
});

test("of two hand overs at once only the first works", async () => {
  const { api, owners, addAdmin } = setup();
  const both = [api.handOver(await addAdmin("nils"), typed("long enough")), api.handOver("a4", typed("long enough"))].map((work) => work.then(() => "done", (error: Error) => error.message));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await Promise.all(both)).toEqual(["done", "Not allowed"]);
  expect(await owners()).toEqual([["nils", true]]);
});

test("a target that was removed or demoted meanwhile, and an owner who left meanwhile, are refused", async () => {
  const { api, hands, settle } = setup();
  const late = async (first: () => unknown) => {
    const work = api.handOver("a4", typed("long enough")).catch((error: Error) => error.message);
    first();
    await vi.advanceTimersByTimeAsync(1000);
    return work;
  };
  expect(await late(() => hands.saveSession(""))).toBe("signedOut");
  as("owner");
  expect(await late(() => as("admin"))).toBe("Not allowed");
  // Sent as an admin, the owner signs in before it is through.
  as("admin");
  expect(await late(() => as("owner"))).toBe("Not allowed");

  const demoted = api.changeAccount("a4", access);
  expect(await settle(api.handOver("a4", typed("long enough")))).toMatchObject({ message: "Only an admin can become the owner" });
  await demoted;
  const removed = api.removeAccount("a4");
  expect(await settle(api.handOver("a4", typed("long enough")))).toMatchObject({ message: "This account does not exist" });
  await removed;
  expect((await api.accounts()).filter((a) => a.owner).map((a) => a.id)).toEqual(["a1"]);
});

test("an old or made up session makes nobody the owner", async () => {
  const owned = async (value: string) => {
    localStorage.setItem(KEY, value);
    const { api } = createSample();
    const session = await api.session();
    localStorage.setItem(KEY, "admin");
    return [session.status === "signedIn" && Boolean(session.account.owner), (await api.accounts()).filter((a) => a.owner).map((a) => a.name)];
  };
  for (const value of ["boss", '{"name":"boss","admin":true}', '{"name":"boss","admin":false,"owner":true}', '{"name":"boss","admin":true,"owner":"yes"}', '{"name":"mira","admin":true,"owner":true}', '{"name":"admin","admin":true,"owner":true}']) {
    expect(await owned(value), value).toEqual([false, ["owner"]]);
  }
  expect(await owned("owner")).toEqual([true, ["owner"]]);
  expect(await owned('{"name":"owner","admin":false}')).toEqual([true, ["owner"]]);
});

test("the setup makes the one owner, also after a reload", async () => {
  localStorage.removeItem(KEY);
  const { api, settle, addAdmin } = setup();
  await settle(api.sendSetupCode(SAMPLE_SETUP_CODE));
  const done = await settle(api.finishSetup({ user: "boss", password: "long enough", discordToken: "", eula: true, server: { name: "First", type: "Fabric", version: "26.4.1", memory: 2 } }));
  expect(done).toMatchObject({ account: { name: "boss", admin: true, owner: true } });
  expect((await api.accounts()).map((a) => [a.name, a.owner])).toEqual([["boss", true]]);
  const reloaded = createSample().api;
  expect(await reloaded.session()).toMatchObject({ account: { name: "boss", owner: true } });
  expect((await reloaded.accounts()).filter((a) => a.owner).map((a) => a.name)).toEqual(["boss"]);
  // Handed over, a reload does not give it back.
  expect(await settle(api.handOver(await addAdmin("nils"), typed("long enough")))).toBe(10 * MINUTE);
  expect(await createSample().api.session()).not.toHaveProperty("account.owner");
});

test("the dev tools show every role again after the owner changed", async () => {
  const { api, dev } = createSampleDev();
  const looks = ["owner", "admin", "moderator", "helper"] as const;
  const check = async () => {
    for (const look of looks) expect(lookOf(dev.lookAs(look))).toBe(look);
    dev.lookAs("owner");
    expect((await api.accounts()).filter((a) => a.owner).map((a) => a.name)).toEqual(["owner"]);
  };
  await check();
  const settle = (work: Promise<unknown>) => Promise.all([work, vi.advanceTimersByTimeAsync(1000)]);
  await settle(api.changeAccount("a2", { ...access, admin: true }));
  await settle(api.handOver("a2", typed("long enough")));
  expect(lookOf(dev.lookAs("moderator"))).toBe("moderator");
  await check();
  await settle(api.handOver("a4", typed("long enough")));
  expect(lookOf(dev.lookAs("admin"))).toBe("admin");
  await check();
  dev.moveOwner();
  expect(lookOf(dev.session())).toBe("coOwner");
  expect((await api.accounts()).filter((a) => a.owner).map((a) => a.name)).toEqual(["finja"]);
  await check();
  expect((await api.accounts()).filter((a) => a.coOwner).map((a) => a.name)).toEqual(["finja"]);
});

test("the main owner gives and takes the role of another owner, whom no admin can change, and they can give it up", async () => {
  const { api, hands, settle } = setup();
  const role = async (id: string) => (await api.accounts()).filter((a) => a.id === id).map((a) => [a.admin, a.coOwner])[0];
  const no = (message: string) => expect.objectContaining({ message });
  expect(await settle(api.giveOwner("a4", typed("wrong")))).toBeNull();
  expect([await settle(api.giveOwner("a2", typed("long enough"))), await settle(api.giveOwner("a5", typed("long enough")))]).toEqual([no("Only an admin can become an owner"), expect.any(Error)]);
  expect([await settle(api.giveOwner("a4", typed("long enough"))), await role("a4")]).toEqual([10 * MINUTE, [true, true]]);
  expect(await settle(api.changeAccount("a4", { admin: false }))).toEqual(no("The owner role goes first"));
  as("nils");
  await api.session();
  for (const work of [() => api.changeAccount("a4", { password: "another long one" }), () => api.removeAccount("a4")]) expect(await settle(work())).toEqual(no("Not an owner's account"));
  for (const work of [() => api.giveOwner("a4", typed("long enough")), () => api.takeOwner("a4", typed("long enough"))]) expect(await settle(work())).toEqual(no("Not allowed"));
  expect(await settle(own(api).giveUpOwner("long enough"))).toMatchObject({ code: "forbidden" });
  as("owner");
  expect([await settle(api.takeOwner("a4", typed("long enough"))), await role("a4")]).toEqual([10 * MINUTE, [true, undefined]]);
  await settle(api.giveOwner("a4", typed("long enough")));
  // Their Minecraft name counts for maintenance as before.
  expect(await api.maintenance("survival")).toMatchObject({ admins: ["Kupferkessel", "Nachtfalter"] });
  as("admin");
  expect(await settle(own(api).giveUpOwner("wrong"))).toBeNull();
  expect([await settle(own(api).giveUpOwner("long enough")), await role("a4"), hands.session()]).toMatchObject([10 * MINUTE, [true, undefined], { status: "signedIn" }]);
  expect((await api.activity({ groups: ["accounts"] })).entries.map((e) => e.kind).filter((kind) => kind.startsWith("owner"))).toEqual(["ownerGivenUp", "ownerGiven", "ownerTaken", "ownerGiven"]);
});

test("finja is another owner, in the role switch too, and giving it up reaches the other tab and outlasts a reload", async () => {
  const { dev } = createSampleDev();
  expect(lookOf(dev.lookAs("coOwner"))).toBe("coOwner");
  const { api, settle } = setup();
  const other = createSample().api;
  for (const tab of [api, other]) expect(await tab.session()).toMatchObject({ account: { name: "finja", admin: true, coOwner: true } });
  expect(await settle(own(api).giveUpOwner("long enough", "123456"))).toBe(10 * MINUTE);
  for (const tab of [api, other, createSample().api]) {
    const session = await tab.session();
    expect(session).toMatchObject({ account: { name: "finja", admin: true } });
    expect(session).not.toHaveProperty("account.coOwner");
  }
  expect(lookOf(dev.lookAs("coOwner"))).toBe("coOwner");
});

test("finja is another owner again when a reload brings the first main owner back", async () => {
  const { api, hands, settle } = setup();
  expect(await settle(api.handOver("a7", typed("long enough")))).toBe(10 * MINUTE);
  hands.saveSession("finja");
  expect(await api.session()).toMatchObject({ account: { name: "finja", owner: true } });
  expect(await createSample().api.session()).toMatchObject({ account: { name: "finja", admin: true, coOwner: true } });
});

test.each([["giveOwner", "admin", "a4"], ["takeOwner", "finja", "a7"]] as const)("%s ends the sessions and the live data of that account", async (act, name, id) => {
  as(name);
  const { api, hands, settle } = setup();
  const events: string[] = [];
  api.connect((event) => events.push(event.type));
  hands.addSession();
  const before = (await api.sessions()).length;
  events.length = 0;
  as("owner");
  await settle(api[act](id, typed("long enough")));
  as(name);
  expect(events).toContain("ended");
  expect((await api.sessions()).length).toBeLessThan(before);
});

test("who may do what to whom with the owner roles, editing and removing", async () => {
  const IDS = { main: "a1", owner: "a7", admin: "a4", serverAdmin: "a6" };
  const NAMES = { main: "owner", owner: "finja", admin: "admin", serverAdmin: "nora" };
  type Who = keyof typeof IDS;
  const DO = {
    give: (api: Api, id: string): Promise<unknown> => api.giveOwner(id, typed("long enough")),
    take: (api: Api, id: string) => api.takeOwner(id, typed("long enough")),
    handOver: (api: Api, id: string) => api.handOver(id, typed("long enough")),
    edit: (api: Api, id: string) => api.changeAccount(id, { password: "another long one" }),
    remove: (api: Api, id: string) => api.removeAccount(id),
  };
  const all = (...acts: (keyof typeof DO)[]) => acts;
  const MAY: Record<Who, Record<Who, (keyof typeof DO)[]>> = {
    // Giving to an owner and taking from an admin change nothing, so they do not fail.
    main: { main: [], owner: all("give", "take", "handOver", "edit", "remove"), admin: all("give", "take", "handOver", "edit", "remove"), serverAdmin: all("take", "edit", "remove") },
    owner: { main: [], owner: [], admin: all("edit", "remove"), serverAdmin: all("edit", "remove") },
    admin: { main: [], owner: [], admin: [], serverAdmin: all("edit", "remove") },
    serverAdmin: { main: [], owner: [], admin: [], serverAdmin: [] },
  };
  for (const who of Object.keys(IDS) as Who[]) {
    for (const whom of Object.keys(IDS) as Who[]) {
      for (const act of Object.keys(DO) as (keyof typeof DO)[]) {
        const { api, hands, settle } = setup();
        hands.saveSession(NAMES[who]);
        const result = await settle(DO[act](api, IDS[whom]));
        expect(!(result instanceof Error), `${who} ${act} ${whom}`).toBe(MAY[who][whom].includes(act));
      }
    }
    const { api, hands, settle } = setup();
    hands.saveSession(NAMES[who]);
    expect(!((await settle(own(api).giveUpOwner("long enough"))) instanceof Error), `${who} gives up`).toBe(who === "owner");
  }
});
