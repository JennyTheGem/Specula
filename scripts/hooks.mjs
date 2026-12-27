// Switches the public check on for commits, their messages and pushes. Worktrees share it. What a hook does already stays.
// Usage: npm run hooks
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOOKS = {
  "pre-commit": "node scripts/check-public.mjs || exit 1",
  "commit-msg": 'node scripts/check-public.mjs --message "$1" || exit 1',
  "pre-push": 'node scripts/check-public.mjs --push "$1" || exit 1',
};

const dir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-path", "hooks"], { encoding: "utf8" }).trim();
mkdirSync(dir, { recursive: true });
for (const [name, line] of Object.entries(HOOKS)) {
  const file = join(dir, name);
  const [shell, ...rest] = (existsSync(file) ? readFileSync(file, "utf8") : "#!/bin/sh\n").split("\n");
  // Right below the first line, the rest can end with an exit.
  if (!rest.some((other) => other.trimEnd() === line)) writeFileSync(file, [shell, line, ...rest].join("\n"));
  chmodSync(file, 0o755);
  console.log(`${name}: on`);
}
