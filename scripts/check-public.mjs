// Fails when a file git would publish contains a local path, an address, a token, a private term or a banned dash.
// Private terms live in the gitignored internal-terms.local: one regex per line, # comments.
// Usage: node scripts/check-public.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function readTerms(file = join(ROOT, "internal-terms.local")) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

const rules = (terms) => [
  { id: "drive-path", re: /(?<!\w)[A-Za-z]:[\\/]/, message: "drive path: the repo is public" },
  { id: "home-path", re: /\/(?:Users|home)\/[^/\s"'`]+/, message: "home path: the repo is public" },
  { id: "email", re: /[\w.+-]{1,64}@(?!example\.)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i, message: "email address: the repo is public" },
  { id: "secret", re: /[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:gh[pousr]|github_pat|npm)_\w{30,}|\bsk-[\w-]{20,}|\bAKIA[A-Z0-9]{16}|\beyJ[\w-]+\.eyJ[\w-]+|discord(?:app)?\.com\/api\/webhooks\/\d/, message: "looks like a token or key" },
  // Loopback, any and the documentation ranges are fine.
  { id: "ip", re: /(?<![\w.])(?!0\.0\.0\.0|127\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\w)/, message: "IP address: the repo is public" },
  { id: "em-dash", re: new RegExp(String.fromCharCode(0x2014)), message: "em dash: reword, or use a comma or colon" },
  { id: "en-dash", re: new RegExp(String.fromCharCode(0x2013)), message: "en dash: use to or a hyphen" },
  ...(terms.length ? [{ id: "private-term", re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.join("|")})(?![\\p{L}\\p{N}])`, "iu"), message: "private term" }] : []),
];

// The upgo schema URL is fine to publish.
const allowed = (file, line) => file === "goals.json" && /^\s*"\$schema":/.test(line);

export function checkText(text, file, terms = []) {
  const all = rules(terms);
  return text.split("\n").flatMap((line, i) =>
    allowed(file, line) ? [] : all.filter((r) => r.re.test(line)).map((r) => ({ file, line: i + 1, id: r.id, message: r.message })),
  );
}

// Never in the repo, even force-added.
const FORBIDDEN = /(^|\/)(\.env(?!\.example$)(\.[^/]+)?|CLAUDE\.local\.md|[^/]+\.local|[^/]+\.db(-\w+)?)$|^data\//;

// Random bytes look like a drive path or a dash now and then, but not like these.
const IN_BINARY = new Set(["home-path", "private-term"]);

function checkFile(buf, file, terms) {
  if (!buf.subarray(0, 8000).includes(0)) return checkText(buf.toString("utf8"), file, terms);
  return checkText(buf.toString("latin1"), file, terms).filter((p) => IN_BINARY.has(p.id));
}

export function checkRepo(root = ROOT, terms = readTerms()) {
  const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 2 ** 28 });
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = checkRepo();
  for (const p of problems) console.log(`  ${p.file}:${p.line}  ${p.id}  ${p.message}`);
  if (problems.length) {
    console.error(`check-public: ${problems.length} problem(s)`);
    process.exitCode = 1;
  } else console.log("check-public: ok");
}
