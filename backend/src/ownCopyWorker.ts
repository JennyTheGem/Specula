import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { CopyError, writeCopy, type CopyJob } from "./ownCopies.ts";

const { file, folder, name, at } = workerData as CopyJob;
let failed = null;
try {
  const db = new Database(file, { readonly: true });
  try {
    writeCopy(db, folder, name, at);
  } finally {
    db.close();
  }
} catch (error) {
  failed = { problem: error instanceof CopyError ? error.problem : "unknown", message: (error as Error).message };
}
parentPort!.postMessage(failed);
