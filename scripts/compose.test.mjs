import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Read as text, there is no package for YAML. scripts/check-docker.mjs asks Docker itself.
const text = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8").replace(/\r\n/g, "\n").replace(/^\s*#.*\n/gm, "");
/** The parts one level below a name, each with its whole text. */
function partsOf(name) {
  const body = new RegExp(`^${name}:\\n((?:(?: .*)?\\n)+)`, "m").exec(text)[1];
  return new Map([...body.matchAll(/^ {2}([\w-]+):\n((?: {4}.*\n|\n)*)/gm)].map(([, part, inner]) => [part, inner]));
}
const services = partsOf("services");
const having = (what) => [...services].filter(([, inner]) => what.test(inner)).map(([name]) => name);
const all = [...services.keys()];

test("the services are these", () => expect(all).toEqual(["backend", "entrance", "docker-helper", "bot"]));

test("every service is locked down, and none takes a piece of it back", () => {
  const locked = /^x-locked: &locked\n((?: .*\n)+)/m.exec(text)[1];
  for (const line of ["init: true", "read_only: true", "cap_drop: [ALL]", 'security_opt: ["no-new-privileges:true"]', "pids_limit: 200", "restart: unless-stopped"]) expect(locked).toContain(`  ${line}\n`);
  expect(locked).toMatch(/driver: local\n +options: \{ max-size: 10m, max-file: "3" \}/);
  expect(having(/^ {4}<<: \*locked$/m)).toEqual(all);
  expect(having(/^ {4}mem_limit: /m)).toEqual(all);
  expect(having(/^ {4}(read_only|cap_drop|cap_add|security_opt|privileged|pid|ipc|userns_mode|devices|env_file|init|logging|tmpfs|pids_limit):/m)).toEqual([]);
  expect(text).not.toMatch(/privileged|cap_add|env_file|network_mode: host|0\.0\.0\.0|unconfined/);
});

test("only the helper runs as root and has Docker's socket, and it has no network", () => {
  expect(having(/docker\.sock/)).toEqual(["docker-helper"]);
  expect(having(/^ {4}user: "0:10001"$/m)).toEqual(["docker-helper"]);
  expect(having(/^ {4}user: "10001:10001"$/m)).toEqual(["backend", "entrance", "bot"]);
  expect(having(/^ {4}network_mode: none$/m)).toEqual(["docker-helper"]);
  expect(having(/ helper:\/run\/specula/)).toEqual(["backend", "docker-helper"]);
  expect(services.get("backend")).toContain("- helper:/run/specula:ro\n");
});

test("the bot comes along without a profile, and DISCORD_BOT says how many of it", () => {
  expect(text).not.toMatch(/profiles:|COMPOSE_PROFILES/);
  expect(having(/^ {4}(scale|deploy):/m)).toEqual(["bot"]);
  expect(services.get("bot")).toContain("    scale: ${DISCORD_BOT:-1}\n");
});

test("secrets go only where they are used", () => {
  expect(having(/SECRET_KEY/)).toEqual(["backend"]);
  expect(having(/BOT_SECRET/)).toEqual(["backend", "bot"]);
  expect(having(/ data:/)).toEqual(["backend"]);
});

test("the backend and the Docker helper get the same ports for Minecraft servers, from one line", () => {
  expect(text.match(/\$\{SERVER_PORTS/g)).toHaveLength(1);
  expect(text).toMatch(/^x-ports: &ports \$\{SERVER_PORTS:-25565-25599\}$/m);
  expect(having(/^ {6}SERVER_PORTS: \*ports$/m)).toEqual(["backend", "docker-helper"]);
  // It looks that its own port is none of them.
  expect(services.get("backend")).toContain("PUBLISHED_PORT: ${PORT:-8080}\n");
});

test("what .env says about the address reaches the backend", () => {
  for (const name of ["PUBLIC_URL", "ALLOW_PLAIN_HTTP"]) expect(services.get("backend")).toContain(`${name}: \${${name}:-}\n`);
});

test("only the entrance is open, only on this computer, and it is in one network only", () => {
  expect(having(/^ {4}(ports|expose):/m)).toEqual(["entrance"]);
  expect(services.get("entrance")).toContain('    ports: ["127.0.0.1:${PORT:-8080}:8080"]\n');
  expect(services.get("entrance")).toMatch(/^ {4}networks:\n {6}front:\n {8}ipv4_address: \S+\.4\n$/m);
  expect(services.get("backend")).toMatch(/TRUSTED_PROXY: \S+\.4\n/);
  expect(services.get("bot")).toMatch(/^ {4}networks: \[bot\]$/m);
});

test("the data volume keeps the name the Docker helper looks for", async () => {
  const { volumeOf } = await import("../backend/src/docker/template.ts");
  expect(volumeOf("x")).toBe("x_data");
  const data = partsOf("volumes").get("data");
  expect(data).not.toContain("name:");
  // Without it ./data stays as it is, and Docker finds no such folder.
  expect(data).toMatch(/^ {4}driver: local$/m);
});
