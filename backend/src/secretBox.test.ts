import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { StartError } from "./config.ts";
import { openDb } from "./db.ts";
import { openSecretBox } from "./secretBox.ts";

const KEY = randomBytes(32).toString("base64");
const TOKEN = "a-bot-token-with-\u00e4";

test("what is sealed opens again, looks different each time and holds nothing in plain", () => {
  const box = openSecretBox(openDb(":memory:"), KEY);
  const [one, two] = [box.seal(TOKEN, "botToken"), box.seal(TOKEN, "botToken")];
  expect([box.open(one, "botToken"), box.open(box.seal("", "botToken"), "botToken")]).toEqual([TOKEN, ""]);
  expect(one.equals(two)).toBe(false);
  expect(one.toString("latin1")).not.toContain("a-bot-token");
});

test("moved to another purpose, changed by a byte, cut or under another key it does not open", () => {
  const box = openSecretBox(openDb(":memory:"), KEY);
  const sealed = box.seal(TOKEN, "botToken");
  expect(() => box.open(sealed, "rconPassword")).toThrow();
  for (let at = 0; at < sealed.length; at++) {
    const changed = Buffer.from(sealed);
    changed[at] ^= 1;
    expect(() => box.open(changed, "botToken"), `byte ${at}`).toThrow();
  }
  for (let length = 0; length < sealed.length; length++) expect(() => box.open(sealed.subarray(0, length), "botToken"), `${length} bytes`).toThrow();
  // Node takes a shorter tag unless it is told not to.
  expect(() => box.open(box.seal("", "botToken").subarray(0, 24), "botToken")).toThrow();
  expect(() => openSecretBox(openDb(":memory:"), randomBytes(32).toString("base64")).open(sealed, "botToken")).toThrow();
});

test("a missing, broken or wrong key stops the start and names both ways out, also with nothing stored", () => {
  const db = openDb(":memory:");
  const start = (key: string) => () => openSecretBox(db, key);
  const broken = ["", " ", KEY.slice(1), KEY.slice(0, -1), `${KEY} `, `"${KEY}"`, KEY.replace(/.=$/, "!="), randomBytes(31).toString("base64"), randomBytes(33).toString("base64"), randomBytes(32).toString("hex")];
  const refused = (key: string) => {
    expect(start(key), key).toThrow(StartError);
    expect(start(key), key).toThrow(/put the old \.env back, or .*npm run forget-secrets/);
  };
  broken.forEach(refused);
  start(KEY)();
  start(KEY)();
  [...broken, randomBytes(32).toString("base64")].forEach(refused);
  expect(db.prepare("SELECT count(*) FROM secrets").pluck().get()).toBe(1);
});

test("in Docker it names the commands that work there", () => {
  const db = openDb(":memory:");
  openSecretBox(db, KEY);
  for (const key of ["", randomBytes(32).toString("base64")]) {
    expect(() => openSecretBox(db, key, true)).toThrow(/"docker compose stop backend" and then "docker compose run --rm backend npm run forget-secrets"/);
    expect(() => openSecretBox(db, key, false)).toThrow(expect.objectContaining({ message: expect.not.stringContaining("docker") }));
  }
});

test("the sentence does not hold the key", () => {
  const key = KEY.slice(1);
  expect(() => openSecretBox(openDb(":memory:"), key)).toThrow(expect.objectContaining({ message: expect.not.stringContaining(key) }));
});
