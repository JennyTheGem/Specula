import Fastify from "fastify";
import { expect, test } from "vitest";
import { createCookies, LASTS, newToken, type CookieKind, type Cookies } from "./cookies.ts";

const DAY = 86_400;
const token = newToken();

/** What an answer sets when a route does this. */
async function written(https: boolean, work: (cookies: Cookies, reply: Parameters<Cookies["clear"]>[0]) => void) {
  const app = Fastify();
  app.get("/", { config: { access: "public" } }, (_, reply) => {
    work(createCookies(https), reply);
    return "ok";
  });
  return [(await app.inject("/")).headers["set-cookie"] ?? []].flat();
}
const reads = (cookie: string | undefined, kind: CookieKind = "session", https = false) => createCookies(https).read({ headers: { cookie } }, kind);

test("a token is new each time and has the form that is read", () => {
  expect(newToken()).not.toBe(token);
  expect(Buffer.from(token, "base64url")).toHaveLength(32);
  expect(reads(`specula=${token}`)).toBe(token);
});

test("each cookie has its name, its time and all attributes", async () => {
  const setAll = (cookies: Cookies, reply: Parameters<Cookies["clear"]>[0]) => {
    for (const kind of ["session", "known", "setup"] as const) cookies.set(reply, kind, token);
  };
  expect(await written(false, setAll)).toEqual([
    `specula=${token}; Max-Age=${30 * DAY}; Path=/; HttpOnly; SameSite=Strict`,
    `specula-known=${token}; Max-Age=${90 * DAY}; Path=/; HttpOnly; SameSite=Strict`,
    `specula-setup=${token}; Max-Age=${DAY}; Path=/; HttpOnly; SameSite=Strict`,
  ]);
  expect(await written(true, setAll)).toEqual([
    `__Host-specula=${token}; Max-Age=${30 * DAY}; Path=/; HttpOnly; SameSite=Strict; Secure`,
    `__Host-specula-known=${token}; Max-Age=${90 * DAY}; Path=/; HttpOnly; SameSite=Strict; Secure`,
    `__Host-specula-setup=${token}; Max-Age=${DAY}; Path=/; HttpOnly; SameSite=Strict; Secure`,
  ]);
});

test("a session cookie lasts what is left, never longer, and one of the past is gone at once", async () => {
  const ages = await written(false, (cookies, reply) => {
    for (const lasts of [90_500, LASTS.session * 2, -5]) cookies.set(reply, "session", token, lasts);
  });
  expect(ages.map((line) => /Max-Age=(\d+)/.exec(line)?.[1])).toEqual(["90", String(30 * DAY), "0"]);
});

test("clearing takes the cookie of the current mode away", async () => {
  expect(await written(true, (cookies, reply) => cookies.clear(reply, "session"))).toEqual(["__Host-specula=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict; Secure"]);
});

test("nothing but a token is ever written", async () => {
  expect(await written(false, (cookies, reply) => expect(() => cookies.set(reply, "session", `${token}; Domain=example.org`)).toThrow("Not a token"))).toEqual([]);
});

test("only the name of the current mode is read", () => {
  const both = `a=b; specula=${token}; specula-known=x`;
  expect([reads(both), reads(both, "known"), reads(both, "setup")]).toEqual([token, null, null]);
  expect([reads(`specula=${token}`, "session", true), reads(`__Host-specula=${token}`, "session", true), reads(`__Host-specula=${token}`)]).toEqual([null, token, null]);
});

test.each([
  ["missing", undefined],
  ["empty", "specula="],
  ["too short", `specula=${token.slice(1)}`],
  ["too long", `specula=${token}a`],
  ["other letters", `specula=${"%".repeat(43)}`],
  ["in quotes", `specula="${token}"`],
  ["another case", `Specula=${token}`],
  ["a longer name", `xspecula=${token}`],
  ["there twice", `specula=${token}; specula=${newToken()}`],
  ["there twice, one of a wrong form", `specula=x; specula=${token}`],
])("a cookie that is %s counts as none", (_, cookie) => expect(reads(cookie)).toBeNull());
