import { join } from "node:path";
import { buildApp } from "./app.ts";
import { openDb } from "./db.ts";

const { PORT = "8080", HOST = "127.0.0.1", DATA_DIR = "../data" } = process.env;

const db = openDb(join(DATA_DIR, "specula.db"));
const app = buildApp(db, { logger: true });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}

await app.listen({ port: Number(PORT), host: HOST });
