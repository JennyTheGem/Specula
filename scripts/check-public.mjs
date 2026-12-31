// Fails when something git would publish contains a local path, an address, a token, a private term or a banned dash.
// Private terms live in the gitignored internal-terms.local of the main checkout, for all its worktrees: one regex per line, # comments.
// Usage: node scripts/check-public.mjs                   every file
//        node scripts/check-public.mjs --message <file>  a commit message (commit-msg hook)
//        node scripts/check-public.mjs --push <remote>   every commit about to be pushed (pre-push hook)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isIPv6 } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const gitIn = (root, input) => (...args) => execFileSync("git", args, { cwd: root, input, maxBuffer: 2 ** 30 });

export function readTerms(root = ROOT, env = process.env) {
  // The main checkout holds the git folder of all worktrees.
  const file = join(dirname(gitIn(root)("rev-parse", "--path-format=absolute", "--git-common-dir").toString("utf8").trim()), "internal-terms.local");
  if (!existsSync(file)) {
    if (env.GITHUB_ACTIONS) return [];
    throw new Error("internal-terms.local is missing in the main checkout. Create it, one private term per line. It can be empty.");
  }
  return readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

const rules = (terms) => [
  { id: "drive-path", re: /(?<!\w)[A-Za-z]:[\\/]/, message: "drive path: the repo is public" },
  { id: "drive-path", re: /(?<![\w.)\]/])\/(?:mnt\/)?[a-z]\/[A-Za-z]\w[\w.-]*\/[\w.-]/, message: "drive path: the repo is public" },
  { id: "share-path", re: /(?<![\w\\])(?:\\{2}[\w$.-]{2,}\\|\\{4}[\w$.-]{2,}\\{2})[\w$.-]{2,}/, message: "network path: the repo is public" },
  { id: "home-path", re: /\/(?:Users|home)\/[^/\s"'`]+|(?<![\w.])\/root\/[\w.-]/, message: "home path: the repo is public" },
  { id: "email", re: /[\w.+-]{1,64}@(?!example\.)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i, message: "email address: the repo is public" },
  { id: "secret", re: /[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:gh[pousr]|github_pat|npm)_\w{30,}|\bsk-[\w-]{20,}|\bAKIA[A-Z0-9]{16}|\beyJ[\w-]+\.eyJ[\w-]+|discord(?:app)?\.com\/api\/webhooks\/\d|\bxox[a-z]-[\w-]{10,}|hooks\.slack\.com\/services\/\w|\bAIza[\w-]{35}/, message: "looks like a token or key" },
  // NAME=value as in .env, compose and JSON files, and what Minecraft keeps in server.properties. A placeholder is fine.
  { id: "secret", re: /\b(?:[A-Z\d_]*(?:_KEY|PASSWORD|SECRET|TOKEN)["']?(?:=|:[ \t]+)|(?:rcon\.password|management-server-secret)=)["']?(?![\s"'$<{.])./, message: "looks like a secret with its value" },
  // Loopback, any and the documentation ranges are fine.
  { id: "ip", re: /(?<![\w.])(?!0\.0\.0\.0|127\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\w)/, message: "IP address: the repo is public" },
  // Public, local network and link addresses, also with a colon or a port behind. 2001:db8 is for documentation.
  { id: "ip", re: { test: (line) => (line.match(/(?<![\w:.])(?!2001:0?db8:)[23f][\da-f]{3}:[\da-f:]+/gi) ?? []).some((found) => isIPv6(found) || isIPv6(found.replace(/:\d*$/, ""))) }, message: "IP address: the repo is public" },
  { id: "em-dash", re: new RegExp(String.fromCharCode(0x2014)), message: "em dash: reword, or use a comma or colon" },
  { id: "en-dash", re: new RegExp(String.fromCharCode(0x2013)), message: "en dash: use to or a hyphen" },
  ...(terms.length ? [{ id: "private-term", re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.join("|")})(?![\\p{L}\\p{N}])`, "iu"), message: "private term" }] : []),
];

// The upgo schema URL is fine to publish.
const allowed = (file, line) => file === "goals.json" && /^\s*"\$schema":/.test(line);

// NeoForge's versions have four numbers like an address.
const withoutLoader = (file, line) => (file === "shared/minecraftVersions.ts" ? line.replace(/\{ loader: "[\d.]+"/, "") : line);

export function checkText(text, file, terms = []) {
  const all = rules(terms);
  return text.split("\n").flatMap((line, i) =>
    allowed(file, line) ? [] : all.filter((r) => r.re.test(withoutLoader(file, line))).map((r) => ({ file, line: i + 1, id: r.id, message: r.message })),
  );
}

// Never in the repo, even force-added.
const FORBIDDEN = /(^|\/)(\.env(?!\.example$)(\.[^/]+)?|CLAUDE\.local\.md|[^/]+\.local|[^/]+\.db(-\w+)?)$|^data\//;

// Random bytes look like a drive path or a dash now and then, but not like these.
const IN_BINARY = new Set(["home-path", "private-term", "secret"]);

/** Its text, or null for a binary file. */
function textOf(buf) {
  const start = buf.subarray(0, 8000);
  const zeros = [0, 0];
  let control = 0;
  start.forEach((byte, i) => {
    if (byte === 0) zeros[i % 2]++;
    else if (byte < 32 && ![9, 10, 12, 13, 27].includes(byte)) control++;
  });
  const [even, odd] = zeros;
  if (even + odd === 0) return buf.toString("utf8");
  const mark = start.length > 1 ? start.readUInt16LE(0) : 0;
  // UTF-16 has a zero in every other byte, at least where it is English.
  if (mark === 0xfeff || (odd > start.length / 8 && even < odd / 8)) return new TextDecoder("utf-16le").decode(buf);
  if (mark === 0xfffe || (even > start.length / 8 && odd < even / 8)) return new TextDecoder("utf-16be").decode(buf);
  // A stray zero does not make it a binary file.
  return even + odd + control <= start.length / 100 + 1 ? buf.toString("utf8") : null;
}

export function checkFile(buf, file, terms = []) {
  const text = textOf(buf);
  const whole = text ?? buf.toString("utf8");
  // Again without zeros: UTF-16 can stand behind other text or inside a binary file.
  const found = [...new Set([whole, whole.replaceAll("\0", "")])].flatMap((t) => checkText(t, file, terms)).filter((p) => text !== null || IN_BINARY.has(p.id));
  return [...new Map(found.map((p) => [`${p.line} ${p.id}`, p])).values()];
}

/** A commit message as the editor leaves it: below the scissors git adds the diff. */
export const checkMessage = (text, terms) => checkText(text.split(/^# -+ >8 -+$/m)[0], "commit message", terms);

export function checkRepo(root = ROOT, terms = readTerms(root)) {
  const git = gitIn(root);
  const list = (...args) => [...new Set(git(...args, "-z").toString("utf8").split("\0").filter(Boolean))];
  const found = list("ls-files", "-co", "--exclude-standard").flatMap((file) => {
    if (FORBIDDEN.test(file)) return [{ file, line: 1, id: "private-file", message: "must stay out of git" }];
    const path = join(root, file);
    return [...checkText(file, file, terms), ...(existsSync(path) ? checkFile(readFileSync(path), file, terms) : [])];
  });
  // A commit takes the staged version, which can differ from the one on disk.
  const staged = list("diff", "--name-only", "--diff-filter=MD").flatMap((file) => checkFile(git("cat-file", "blob", `:${file}`), file, terms));
  return [...found, ...staged];
}

/** The names in a tree object: mode, space, name, zero, id. */
function namesIn(tree, idBytes) {
  const names = [];
  for (let at = 0; at < tree.length; ) {
    const end = tree.indexOf(0, at);
    const [mode, name] = tree.toString("utf8", at, end).split(/ (.*)/s);
    names.push(mode === "40000" ? `${name}/` : name);
    at = end + 1 + idBytes;
  }
  return names;
}

/** Everything a push sends that this remote does not have yet. `refs` is what git gives the pre-push hook, an address instead of a name has nothing yet. */
export function checkPush(refs, root = ROOT, terms = readTerms(root), remote = "") {
  const sent = refs.split("\n").map((line) => line.split(" ")).filter(([, id]) => id && !/^0+$/.test(id));
  if (!sent.length) return [];
  const objects = gitIn(root)("rev-list", "--objects", ...sent.map(([, id]) => id), "--not", `--remotes${remote && `=${remote}`}`).toString("utf8").split("\n").filter(Boolean).map((line) => [line.split(" ", 1)[0], line.slice(line.indexOf(" ") + 1 || line.length)]);
  const out = gitIn(root, objects.map(([id]) => id).join("\n"))("cat-file", "--batch");
  const found = sent.flatMap(([, , name]) => checkText(name, name, terms));
  const seen = new Set();
  let at = 0;
  for (const [id, path] of objects) {
    const end = out.indexOf(10, at);
    const [, type, size] = out.toString("utf8", at, end).split(" ");
    const body = out.subarray(end + 1, end + 1 + Number(size));
    at = end + 2 + Number(size);
    const commit = id.slice(0, 7);
    if (type === "blob") found.push(...checkFile(body, path, terms));
    else if (type === "tree") {
      // A renamed or copied file sends no blob, only its name.
      for (const name of namesIn(body, id.length / 2)) {
        const full = path ? `${path}/${name}` : name;
        if (seen.has(full)) continue;
        seen.add(full);
        found.push(...(FORBIDDEN.test(full) ? [{ file: full, line: 1, id: "private-file", message: "must stay out of git" }] : checkText(full, full, terms)));
      }
    } else {
      const [head, ...message] = body.toString("utf8").split("\n\n");
      const people = head.split("\n").filter((line) => /^(author|committer|tagger) /.test(line)).join("\n");
      found.push(...checkText(people, `author of ${commit}`, terms).filter((p) => p.id === "private-term"), ...checkText(message.join("\n\n"), `message of ${commit}`, terms));
    }
  }
  return found;
}

function run([mode, target]) {
  if (mode === "--message") return checkMessage(readFileSync(target, "utf8"), readTerms());
  if (mode === "--push") return checkPush(readFileSync(0, "utf8"), ROOT, readTerms(), target);
  return checkRepo();
}

if (import.meta.main) {
  let problems = [];
  try {
    problems = run(process.argv.slice(2));
  } catch (error) {
    console.error(`check-public: ${error.message}`);
    process.exit(1);
  }
  for (const p of problems) console.log(`  ${p.file}:${p.line}  ${p.id}  ${p.message}`);
  if (problems.length) {
    console.error(`check-public: ${problems.length} problem(s)`);
    process.exitCode = 1;
  } else console.log("check-public: ok");
}
