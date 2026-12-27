import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readConfig, StartError } from "./config.ts";

test("without settings it stays on this computer, an empty one counts as not set", () => {
  const plain = readConfig({});
  expect(plain).toMatchObject({ port: 8080, host: "127.0.0.1", publishedOn: "127.0.0.1", publicUrl: null, https: false, trustedProxy: null });
  expect(readConfig({ PORT: "", HOST: "", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR: "", SECRET_KEY: "" })).toEqual(plain);
});

test.each(["-1", "65536", "80.5", "http", "0x1F9999"])("%s is no port", (PORT) => expect(() => readConfig({ PORT })).toThrow(StartError));

test("what would open it beyond this computer stops the start until its checks are built", () => {
  for (const open of [{ HOST: "0.0.0.0" }, { PUBLISHED_ON: "0.0.0.0" }, { PUBLIC_URL: "https://specula.example.org" }, { TRUSTED_PROXY: "192.0.2.1" }, { ALLOW_PLAIN_HTTP: "yes" }]) {
    expect(() => readConfig(open), JSON.stringify(open)).toThrow("not built");
  }
});

test(".env.example has every name that is read", () => {
  const read = new Set<string>();
  readConfig(new Proxy({}, { get: (_, name) => void read.add(String(name)) }));
  const example = readFileSync(new URL("../../.env.example", import.meta.url), "utf8").split(/\r?\n/);
  expect(read.size).toBe(8);
  expect([...read].filter((name) => !example.some((line) => line.startsWith(`${name}=`)))).toEqual([]);
});
