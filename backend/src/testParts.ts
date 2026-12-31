import { readConfig, type Config } from "./config.ts";
import { openDb } from "./db.ts";
import { OutsideError } from "./outside.ts";
import { createParts, type Parts } from "./parts.ts";

/** Any 32 bytes, only for tests. */
export const SECRET_KEY = Buffer.alloc(32, "test").toString("base64");

/** Another 32, for the door of the bot. */
export const BOT_SECRET = Buffer.alloc(32, "door").toString("base64");

/** Parts for a test: a database in memory, scrypt that costs nothing, and no other host in reach. Whatever is given takes their place. */
export const testParts = ({ config, ...given }: Partial<Omit<Parts, "config">> & { config?: Partial<Config> } = {}) =>
  createParts({ db: given.db ?? openDb(":memory:"), scrypt: { N: 16, r: 1, p: 1 }, outside: () => Promise.reject(new OutsideError("unreachable")), ...given, config: { ...readConfig({ SECRET_KEY }), ...config } });
