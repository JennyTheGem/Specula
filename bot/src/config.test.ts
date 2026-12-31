import { expect, test } from "vitest";
import { readConfig, StartError } from "./config.ts";

const BOT_SECRET = Buffer.alloc(32, "door").toString("base64");
const problem = (env: Record<string, string | undefined>) => {
  try {
    readConfig(env);
  } catch (error) {
    if (error instanceof StartError) return error.message;
    throw error;
  }
  return null;
};

test("the bot reads its secret and the address of the backend", () => {
  expect(readConfig({ BOT_SECRET })).toEqual({ secret: BOT_SECRET, url: "http://127.0.0.1:8081" });
  expect(readConfig({ BOT_SECRET, SECRET_KEY: "", BACKEND_URL: " " })).toEqual({ secret: BOT_SECRET, url: "http://127.0.0.1:8081" });
  for (const url of ["http://backend:8081", "https://specula.example.org", "http://[::1]:8081"]) for (const end of ["", "/"]) expect(readConfig({ BOT_SECRET, BACKEND_URL: url + end }).url).toBe(url);
});

test.each<[string, string, string?]>([
  ...["", "x", BOT_SECRET.slice(1), ` ${BOT_SECRET}`, `${BOT_SECRET}\n`, BOT_SECRET.replace("=", ""), Buffer.alloc(31).toString("base64"), Buffer.alloc(33).toString("base64"), undefined].map((text): [string, string, string?] => [JSON.stringify(text), "BOT_SECRET", text]),
  ...["backend:8081", "ftp://backend", "file:///etc", "http://", "http://backend/stream", "http://backend?a=1", "http://backend#a", "http://bot:a-mark@backend", "not an address"].map((text): [string, string, string] => [text, "BACKEND_URL", text]),
  ...["x", " ", BOT_SECRET].map((text): [string, string, string] => [JSON.stringify(text), "SECRET_KEY", text]),
])("%s stops the start with one sentence about %s", (_, name, text) => {
  const said = problem({ BOT_SECRET, [name]: text })!;
  expect(said).toMatch(new RegExp(`^${name} [^\\n]+\\.$`));
  // It never says what was typed.
  if (text && text.length > 9) expect(said).not.toContain(text);
});
