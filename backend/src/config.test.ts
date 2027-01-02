import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { opensHere, readConfig, StartError } from "./config.ts";

const URL_ = "https://specula.example.org";
const PROXY = "192.0.2.1";
/** An address in the network that starts so. Whole ones are refused in this public repo. */
const inNet = (start: string) => `${start}${start.endsWith(":") ? ":" : "."}7`;

test("without settings it stays on this computer, an empty one counts as not set", () => {
  const plain = readConfig({});
  expect(plain).toMatchObject({ port: 8080, host: "127.0.0.1", publishedOn: "127.0.0.1", publicUrl: null, https: false, trustedProxy: null, botPort: 8081, botHost: "127.0.0.1", botSecret: "", helperSocket: null, serverPorts: { from: 25565, to: 25599 } });
  expect(readConfig({ PORT: "", HOST: "", PUBLISHED_ON: "", PUBLIC_URL: "", TRUSTED_PROXY: "", ALLOW_PLAIN_HTTP: "", DATA_DIR: "", SECRET_KEY: "", BOT_PORT: "", BOT_HOST: "", BOT_SECRET: "", HELPER_SOCKET: "", SERVER_PORTS: "" })).toEqual(plain);
});

test.each(["-1", "65536", "80.5", "http", "0x50", "1e3"])("%s is no port", (port) => {
  for (const name of ["PORT", "BOT_PORT"]) expect(() => readConfig({ [name]: port })).toThrow(new StartError(`${name} has to be a number from 0 to 65535.`));
});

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
  ...["0.0.0.0", "::", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "0", "localhost", "backend", "127.0.0.1:8081", "127.0.0.1, 127.0.0.2", "127.0.0.1%x", "127.0.0.1%.example.org", "203.0.113.7", "::ffff:203.0.113.7", "2001:db8::7", "::10", "fc::1", ...["1.0.0", "100.64.0", "172.15.0", "172.32.0", "192.169.0", "fe80:", "ff02:"].map(inNet)].map((BOT_HOST) => [`${BOT_HOST} for the bot`, { BOT_HOST }, "BOT_HOST has to be the one IP address"] as [string, Record<string, string>, string]),
  ...["helper.sock", "./helper.sock", `/${"a".repeat(107)}`].map((HELPER_SOCKET) => [`${HELPER_SOCKET.slice(0, 20)} as the helper's socket`, { HELPER_SOCKET }, "HELPER_SOCKET has to be the full path"] as [string, Record<string, string>, string]),
  ...["25565", "80-90", "25599-25565", "25565-70000", "a-b"].map((SERVER_PORTS) => [`${SERVER_PORTS} for the servers`, { SERVER_PORTS }, "SERVER_PORTS has to be a range"] as [string, Record<string, string>, string]),
  ["the port of Specula among those of the servers", { PORT: "8080", SERVER_PORTS: "8000-8080" }, "PORT lies inside SERVER_PORTS"],
  ["the port it is published on among those of the servers", { PORT: "8080", PUBLISHED_PORT: "9000", SERVER_PORTS: "9000-9010" }, "PORT lies inside SERVER_PORTS"],
  ["one port for people and the bot", { PORT: "8081", ["BOT_SECRET"]: "x" }, "another port than PORT"],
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
  ["the port of the bot, without a secret for it", { PORT: "8081" }, { port: 8081 }],
  ["the bot in a network of its own", { BOT_HOST: ` ${inNet("172.20.0")} `, BOT_PORT: "9000", ["BOT_SECRET"]: " as typed " }, { botHost: inNet("172.20.0"), botPort: 9000, botSecret: " as typed " }],
  ...["127.0.0.2", "::1", ...["10.0.0", "172.16.0", "172.31.0", "192.168.0", "fc00:", "fd12:"].map(inNet)].map((BOT_HOST) => [`the bot at ${BOT_HOST}`, { BOT_HOST }, { botHost: BOT_HOST }] as [string, Record<string, string>, object]),
  ["with a Docker helper", { HELPER_SOCKET: " /run/specula/helper.sock " }, { helperSocket: "/run/specula/helper.sock" }],
  ["another range for the servers", { SERVER_PORTS: " 30000-30001 " }, { serverPorts: { from: 30000, to: 30001 } }],
  ["a port of the servers that it only has inside its container", { PORT: "8080", PUBLISHED_PORT: "9000", SERVER_PORTS: "8000-8100" }, { port: 8080 }],
  ["IPv6 of this computer", { HOST: "::1" }, { host: "::1", publishedOn: "::1" }],
])("%s runs", (_, env, config) => expect(readConfig(env)).toMatchObject(config));

/** What people could type as the address of this computer, as new URL reads it, and what only looks like it. */
test.each([
  ...["http://localhost:8080", "http://localhost", "HTTP://LOCALHOST:8080/", " http://localhost:8080 ", "http://127.0.0.1:8080", "http://127.0.0.2", "http://127.1", "http://0x7f.1", "http://2130706433", "http://127.0.0.1.", "http://[::1]:8080", "http://[0:0:0:0:0:0:0:1]", "http://[::ffff:127.0.0.1]"].map((address) => [address, true] as const),
  ...["https://localhost:8080", "https://127.0.0.1", "http://localhost.", "http://localhost.example.org", "http://x.localhost", "http://127.0.0.1.example.org", "http://127.0.0.1%2eexample.org", "http://127.example.org", "http://a@localhost:8080", "http://localhost:8080@example.org", "http://localhost/panel", "http://localhost/?a", "http://0.0.0.0", "http://[::]", "http://[::2]", "http://192.0.2.7", "http://specula.example.org", "ws://localhost", "localhost:8080", ""].map((address) => [address, false] as const),
])("%s opens on this computer only: %s", (address, here) => expect(opensHere(address)).toBe(here));

test(".env.example has every name that is read", () => {
  const read = new Set<string>();
  readConfig(new Proxy({}, { get: (_, name) => void read.add(String(name)) }));
  const example = readFileSync(new URL("../../.env.example", import.meta.url), "utf8").split(/\r?\n/);
  expect(read.size).toBe(14);
  expect([...read].filter((name) => !example.some((line) => line.startsWith(`${name}=`)))).toEqual([]);
});
