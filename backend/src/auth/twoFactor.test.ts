import { expect, test } from "vitest";
import { createSecretBox } from "../secretBox.ts";
import { appOf, filledApp, withTwoFactor } from "../testAccounts.ts";
import { accountOf } from "./gate.ts";
import { codesLeft, findCode, finishWaiting, isOn, kindOf, SETUP, startWaiting, turnOff } from "./twoFactor.ts";

/** The filled app, a clock to move, and a session of mira. */
async function filled() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const { parts, ids } = await filledApp({ clock: () => time.now });
  const mira = { id: ids.mira, name: "mira" };
  const session = (account = mira.id) => parts.sessions.change(({ open }) => open(account, { address: "192.0.2.1", userAgent: "" })).id;
  /** Uses a code up when it counts. */
  const use = (typed: string, who = mira) => {
    const found = findCode(parts, who, typed);
    found?.();
    return found !== null;
  };
  const purposes = () => parts.db.prepare("SELECT purpose FROM secrets WHERE purpose <> 'check' ORDER BY purpose").pluck().all();
  return { parts, ids, time, mira, session, use, purposes };
}

test("a code counts once, with spaces too, and never for someone else", async () => {
  const { parts, ids, time, use } = await filled();
  const { code } = withTwoFactor(parts, ids.mira);
  withTwoFactor(parts, ids.adam);
  expect(use(code(), { id: ids.adam, name: "adam" })).toBe(false);
  expect(use(code(), { id: ids.jonas, name: "jonas" })).toBe(false);
  expect([use(`${code().slice(0, 3)} ${code().slice(3)}`), use(code()), use(code(-1)), use(code(1)), use("")]).toEqual([true, false, false, true, false]);
  time.now += 60_000;
  expect(use(code())).toBe(true);
});

test("a clock that ran ahead locks nobody out", async () => {
  const { parts, ids, time, use } = await filled();
  const { code } = withTwoFactor(parts, ids.mira);
  time.now += 86_400_000;
  expect(use(code())).toBe(true);
  time.now -= 86_400_000;
  expect([use(code()), use(code())]).toEqual([true, false]);
});

test("each of the ten recovery codes counts once, in any spelling, and is stored as a hash only", async () => {
  const { parts, ids, use } = await filled();
  const { recovery } = withTwoFactor(parts, ids.mira);
  expect([recovery.length, new Set(recovery).size]).toEqual([10, 10]);
  for (const code of recovery) expect(code).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);
  expect([kindOf(recovery[0]), kindOf("123456"), kindOf(""), kindOf(recovery[0].slice(1))]).toEqual(["recovery", "app", "app", "app"]);
  expect(use(recovery[0], { id: ids.adam, name: "adam" })).toBe(false);
  expect([use(recovery[0].toLowerCase().replaceAll("-", " ")), use(recovery[0]), codesLeft(parts.db, ids.mira)]).toEqual([true, false, 9]);
  expect(parts.db.prepare("SELECT kind, name, details FROM activity").all()).toEqual([{ kind: "recoveryCodeUsed", name: "mira", details: "{}" }]);
  const bytes = parts.db.serialize().toString("latin1");
  for (const code of recovery) for (const form of [code, code.replaceAll("-", "")]) expect(bytes).not.toContain(form);
});

test("on without a secret that opens: no code counts, a recovery code does", async () => {
  const { parts, ids, use } = await filled();
  const { code, recovery } = withTwoFactor(parts, ids.mira);
  const other = createSecretBox(Buffer.alloc(32, "other"));
  parts.db.prepare("UPDATE secrets SET sealed = ? WHERE purpose = ?").run(other.seal("x", `twoFactor ${ids.mira}`), `twoFactor ${ids.mira}`);
  expect([use(code()), use("000000"), use(recovery[0])]).toEqual([false, false, true]);
  parts.db.exec("DELETE FROM secrets");
  expect([use(code()), use(recovery[1]), isOn(parts.db, ids.mira), accountOf(parts.db, ids.mira)?.twoFactor]).toEqual([false, true, true, true]);
});

test("a new secret counts after its first right code, only for its session and ten minutes", async () => {
  const { parts, time, mira, session, use, purposes } = await filled();
  const [one, two] = [session(), session()];
  expect(finishWaiting(parts, mira.id, one, "000000")).toBe("over");
  const first = appOf(parts, startWaiting(parts, mira.id, one));
  expect([isOn(parts.db, mira.id), purposes()]).toEqual([false, [`twoFactorSetup ${mira.id}`]]);
  expect(finishWaiting(parts, mira.id, two, first())).toBe("over");
  time.now += SETUP;
  expect(finishWaiting(parts, mira.id, one, first())).toBe("over");
  time.now -= SETUP + 1;
  expect(finishWaiting(parts, mira.id, one, first())).toBe("over");
  // Another start ends the one before.
  const code = appOf(parts, startWaiting(parts, mira.id, two));
  time.now += SETUP - 1;
  expect([finishWaiting(parts, mira.id, one, code()), finishWaiting(parts, mira.id, two, first()), isOn(parts.db, mira.id)]).toEqual(["over", null, false]);
  expect(finishWaiting(parts, mira.id, two, code())).toHaveLength(10);
  expect([isOn(parts.db, mira.id), purposes(), use(code()), finishWaiting(parts, mira.id, two, code(1))]).toEqual([true, [`twoFactor ${mira.id}`], false, "over"]);
});

test("set up again keeps the old secret until the new one had its first code, and ends the old recovery codes", async () => {
  const { parts, mira, session, use } = await filled();
  const { code, recovery } = withTwoFactor(parts, mira.id);
  const here = session();
  const next = appOf(parts, startWaiting(parts, mira.id, here));
  expect([use(next()), use(code())]).toEqual([false, true]);
  expect(finishWaiting(parts, mira.id, here, next())).toHaveLength(10);
  expect([use(code(1)), use(recovery[0]), use(next(1))]).toEqual([false, false, true]);
});

test("off leaves nothing behind", async () => {
  const { parts, ids, mira, session, purposes } = await filled();
  withTwoFactor(parts, mira.id);
  withTwoFactor(parts, ids.adam);
  startWaiting(parts, mira.id, session());
  expect([turnOff(parts.db, mira.id), turnOff(parts.db, mira.id), isOn(parts.db, mira.id), codesLeft(parts.db, mira.id)]).toEqual([true, false, false, 0]);
  expect([purposes(), isOn(parts.db, ids.adam)]).toEqual([[`twoFactor ${ids.adam}`], true]);
});
