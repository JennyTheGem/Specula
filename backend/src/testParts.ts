import { readConfig, type Config } from "./config.ts";
import { openDb } from "./db.ts";
import { createParts, type Parts } from "./parts.ts";

/** Any 32 bytes, only for tests. */
export const SECRET_KEY = Buffer.alloc(32, "test").toString("base64");

/** Parts for a test: a database in memory and scrypt that costs nothing. Whatever is given takes their place. */
export const testParts = ({ config, ...given }: Partial<Omit<Parts, "config">> & { config?: Partial<Config> } = {}) =>
  createParts({ db: given.db ?? openDb(":memory:"), scrypt: { N: 16, r: 1, p: 1 }, ...given, config: { ...readConfig({ SECRET_KEY }), ...config } });
