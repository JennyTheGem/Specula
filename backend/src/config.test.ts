import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readConfig, StartError } from "./config.ts";

const URL_ = "https://specula.example.org";
const PROXY = "192.0.2.1";

test("without settings it stays on this computer, an empty one counts as not set", () => {
  const plain = readConfig({});
  expect(plain).toMatchObject({ port: 8080, host: "127.0.0.1", publishedOn: "127.0.0.1", publicUrl: null, https: false, trustedProxy: null });
  expect(readConfig({ PORT: "", HOST: "", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR: "", SECRET_KEY: "" })).toEqual(plain);
});

test.each(["-1", "65536", "80.5", "http", "0x50", "1e3"])("%s is no port", (PORT) => expect(() => readConfig({ PORT })).toThrow(StartError));

test.each<[string, Record<string, string>, string]>([
  ["open without https", { HOST: "0.0.0.0" }, "without encryption"],
  ["open without https, all of IPv6", { HOST: "::" }, "without encryption"],
  ["published without https", { PUBLISHED_ON: "0.0.0.0" }, "without encryption"],
  ["published on one address", { HOST: "0.0.0.0", PUBLISHED_ON: "203.0.113.5" }, "without encryption"],
  ["open with an http address", { HOST: "0.0.0.0", PUBLIC_URL: "http://specula.example.org" }, "without encryption"],
  ["an http address behind a proxy on this machine", { PUBLIC_URL: "http://specula.example.org", TRUSTED_PROXY: "127.0.0.1" }, "has to start with https"],
  ["a name that only looks like this computer", { PUBLIC_URL: "http://127.0.0.1.example.org" }, "has to start with https"],
  ["plain http without an address", { HOST: "0.0.0.0", ALLOW_PLAIN_HTTP: "yes" }, "ALLOW_PLAIN_HTTP=yes needs"],
  ["plain http with an https address", { ALLOW_PLAIN_HTTP: "yes", PUBLIC_URL: URL_, TRUSTED_PROXY: PROXY }, "ALLOW_PLAIN_HTTP=yes needs"],
  ["another word than yes", { ALLOW_PLAIN_HTTP: "true", PUBLIC_URL: "http://specula.example.org" }, "yes or no"],
  ["https without a proxy", { PUBLIC_URL: URL_ }, "needs TRUSTED_PROXY"],
  ["https open past the proxy", { HOST: "0.0.0.0", PUBLIC_URL: URL_, TRUSTED_PROXY: PROXY }, "around your proxy"],
  ...["0.0.0.0", "::", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0"].map((PUBLISHED_ON) => [`https published on ${PUBLISHED_ON}`, { PUBLISHED_ON, PUBLIC_URL: URL_, TRUSTED_PROXY: PROXY }, "around your proxy"] as [string, Record<string, string>, string]),
  ...["192.0.2.0/24", "true", "caddy", "192.0.2.1, 192.0.2.2", "192.0.2.1:80", "loopback"].map((TRUSTED_PROXY) => [`${TRUSTED_PROXY} as proxy`, { PUBLIC_URL: URL_, TRUSTED_PROXY }, "one exact IP address"] as [string, Record<string, string>, string]),
  ...["specula.example.org", "ftp://specula.example.org", `${URL_}/panel`, `${URL_}/?a`, `${URL_}/#a`, "https://me:pw@example.org", "https://"].map((PUBLIC_URL) => [`${PUBLIC_URL} as address`, { PUBLIC_URL, TRUSTED_PROXY: PROXY }, "only scheme, name and port"] as [string, Record<string, string>, string]),
  ["a name to listen on", { HOST: "example.org" }, "HOST has to be"],
])("%s stops the start with one sentence", (_, env, text) => {
  const run = () => readConfig(env);
  expect(run).toThrow(StartError);
  expect(run).toThrow(text);
  expect(run).toThrow(/^[^\n]+\.$/);
});

test.each([
  ["in a container, published on this machine only", { HOST: "0.0.0.0", PUBLISHED_ON: "127.0.0.1" }, { publicUrl: null, https: false }],
  ["https behind a proxy", { PUBLIC_URL: `${URL_}/`, TRUSTED_PROXY: "::ffff:192.0.2.1" }, { publicUrl: URL_, https: true, trustedProxy: PROXY }],
  ["https, published for a proxy elsewhere", { HOST: "0.0.0.0", PUBLISHED_ON: "192.0.2.5", PUBLIC_URL: "HTTPS://Specula.Example.org:443", TRUSTED_PROXY: PROXY }, { publicUrl: URL_, https: true }],
  ["plain http, when it is wanted", { HOST: "0.0.0.0", PUBLIC_URL: "http://192.0.2.9:8080", ALLOW_PLAIN_HTTP: "yes" }, { publicUrl: "http://192.0.2.9:8080", https: false, allowPlainHttp: true }],
  ["an http address of this computer", { PUBLIC_URL: "http://localhost:8080" }, { publicUrl: "http://localhost:8080" }],
  ["IPv6 of this computer", { HOST: "::1" }, { host: "::1", publishedOn: "::1" }],
])("%s runs", (_, env, config) => expect(readConfig(env)).toMatchObject(config));

test(".env.example has every name that is read", () => {
  const read = new Set<string>();
  readConfig(new Proxy({}, { get: (_, name) => void read.add(String(name)) }));
  const example = readFileSync(new URL("../../.env.example", import.meta.url), "utf8").split(/\r?\n/);
  expect(read.size).toBe(8);
  expect([...read].filter((name) => !example.some((line) => line.startsWith(`${name}=`)))).toEqual([]);
});
