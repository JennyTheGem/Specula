import { join } from "node:path";
import { ESLint } from "eslint";
import { expect, test } from "vitest";

const eslint = new ESLint({ cwd: join(import.meta.dirname, "..") });
/** Which of the lines a rule of the backend forbids. */
async function forbidden(lines, file) {
  const [{ messages }] = await eslint.lintText(lines.join("\n"), { filePath: `backend/src/${file}` });
  return lines.filter((_, i) => messages.some(({ ruleId, line }) => ruleId?.startsWith("no-restricted-") && line === i + 1));
}

test("only serverFiles.ts opens what lies below servers", async () => {
  const bad = ['import "./openSafely.ts";', 'import "../../frontend/src/a.ts";', 'join(dataDir, "servers", id);', "path.resolve(dataDir, `servers/${id}`);", "join(dataDir, `servers`, id);", 'join(dataDir, "servers/" + id + "/a");', 'await import("./openSafely.ts");', "join(`${data}/servers`, id);", "`${config.dataDir}/servers/${id}`;", 'dataDir + "/servers/" + id;'];
  const good = ["`/api/servers/${id}`;", '["servers"].join();', 'resolve("servers");', 'join(dataDir, "own-backups");', 'join(dataDir, "observers/" + id);', 'import "./openSafelyNot.ts";', "join(dataDir, `observers/${id}`);"];
  expect(await forbidden([...bad, ...good], "invented.ts")).toEqual(bad);
  expect(await forbidden(bad, "serverFiles.ts")).toEqual([bad[1]]);
});
