// Prints fresh lines for shared/minecraftVersions.ts from the lists of Mojang, the loaders, Modrinth and Docker Hub. It writes nothing: look at them, then put them in by hand.
// Only what each project itself calls stable. A line that is there already stays in the table for good, one that is no longer offered gets offered: false.
// Usage: npm run -s minecraft-versions                  every version of the table and the newest release
//        npm run -s minecraft-versions -- 26.4.1 26.3   only these
import { inflateRawSync } from "node:zlib";
import { pathToFileURL } from "node:url";

import { compareVersions, FIRST_VERSION, IMAGES, MINECRAFT } from "../shared/minecraftVersions.ts";

const isPlain = (version) => /^\d+(\.\d+)+$/.test(version);
const newest = (versions) => versions.filter(isPlain).sort(compareVersions).at(-1) ?? null;

/** [version, address of its details], newest first. */
export const releasesOf = (manifest) => manifest.versions.filter(({ type, id }) => type === "release" && isPlain(id)).map(({ id, url }) => [id, url]);

/** Fabric marks its stable ones, Quilt gives the others a name such as 0.31.0-beta.9. */
export const loaderOf = (list) => newest(list.filter(({ stable }) => stable !== false).map(({ version }) => version));

/** Only a recommended one. */
export const forgeOf = ({ promos }, version) => (Object.hasOwn(promos, `${version}-recommended`) ? promos[`${version}-recommended`] : null);

/** 21.4.161 is for 1.21.4, and the ones for 26.3 start with 26.3.0. Null while there are only betas. For 1.20.1 it was still called forge, with a list of its own. */
export function neoForgeOf({ versions }, version) {
  if (version === "1.20.1") return newest(versions.filter((one) => one.startsWith("1.20.1-")).map((one) => one.slice("1.20.1-".length)));
  const [first, second, third = "0"] = version.split(".");
  const start = first === "1" ? `${second}.${third}.` : `${first}.${second}.${third}.`;
  return newest(versions.filter((one) => one.startsWith(start)));
}

export function paperOf(builds) {
  const stable = builds.filter(({ channel }) => channel === "STABLE").map(({ id }) => id);
  return stable.length ? String(Math.max(...stable)) : null;
}

/** Purpur has no mark for a build, but names the version it calls current. What is newer than that is not finished. */
export const purpurIsReady = ({ metadata, versions }, version) => versions.includes(version) && compareVersions(version, metadata.current) <= 0;

/** Every release for this loader and version, newest first. */
export const modrinthOf = (list, loader, version) =>
  list
    .filter((one) => one.version_type === "release" && one.loaders.includes(loader) && one.game_versions.includes(version))
    .sort((a, b) => b.date_published.localeCompare(a.date_published));

/** The Java that all classes of a jar need. */
export function javaOf(jar) {
  let end = jar.length - 22;
  while (end >= 0 && jar.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is no jar.");
  let at = jar.readUInt32LE(end + 16);
  let java = 0;
  for (let left = jar.readUInt16LE(end + 10); left > 0; left--) {
    const name = jar.toString("latin1", at + 46, at + 46 + jar.readUInt16LE(at + 28));
    // What is in META-INF/versions is only read by a newer Java.
    if (name.endsWith(".class") && !name.startsWith("META-INF/")) {
      const local = jar.readUInt32LE(at + 42);
      const start = local + 30 + jar.readUInt16LE(local + 26) + jar.readUInt16LE(local + 28);
      const packed = jar.subarray(start, start + jar.readUInt32LE(at + 20));
      java = Math.max(java, (jar.readUInt16LE(at + 10) ? inflateRawSync(packed) : packed).readUInt16BE(6) - 44);
    }
    at += 46 + jar.readUInt16LE(at + 28) + jar.readUInt16LE(at + 30) + jar.readUInt16LE(at + 32);
  }
  return java;
}

/** The newest numbered release of the image that has all of these Javas. */
export function imageRelease(tags, javas) {
  const releases = tags.flatMap((tag) => /^(\d{4}\.\d+\.\d+)-java\d+$/.exec(tag)?.[1] ?? []);
  return newest([...new Set(releases)].filter((release) => javas.every((java) => tags.includes(`${release}-java${java}`))));
}

/** What gets printed becomes code, so a list may only put in what looks like a version, id or digest. */
function checked(value, pattern) {
  if (!pattern.test(value)) throw new Error(`A list has something unexpected: ${JSON.stringify(value)}`);
  return `"${value}"`;
}
const file = (one) => (one ? `{ version: ${checked(one.version_number, /^\d+\.\d+[\w.+-]*$/)}, id: ${checked(one.id, /^[A-Za-z0-9]{8}$/)} }` : "null");
const number = (value) => (value === null ? "null" : checked(value, /^\d+(\.\d+)*$/));
export const lineOf = (version, { loader = null, installer = null, map = null, fabricApi = null }) =>
  `    ${number(version)}: { loader: ${number(loader)}, installer: ${number(installer)}, offered: true, map: ${file(map)}, fabricApi: ${file(fabricApi)} },`;
export const imageLine = (java, tag, digest) => `  ${java}: { tag: ${checked(tag, /^\d{4}\.\d+\.\d+-java\d+$/)}, digest: ${checked(digest, /^sha256:[0-9a-f]{64}$/)} },`;

async function get(url, headers = {}) {
  const answer = await fetch(url, { headers: { "user-agent": "minecraft-version-list", ...headers }, signal: AbortSignal.timeout(60_000) });
  if (!answer.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${answer.status} for ${url}`), { status: answer.status });
  return answer;
}
const json = async (url, headers) => (await get(url, headers)).json();
/** An empty list for a version they do not know: some say so with a 404. */
const listOf = (url) =>
  json(url).catch((error) => {
    if (error.status === 404) return [];
    throw error;
  });

async function images() {
  const name = "itzg/minecraft-server";
  const { token } = await json(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${name}:pull`);
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" };
  const base = "https://registry-1.docker.io";
  const tags = [];
  for (let next = `/v2/${name}/tags/list?n=1000`; next; ) {
    const answer = await get(new URL(next, base), headers);
    tags.push(...(await answer.json()).tags);
    next = /<([^>]+)>/.exec(answer.headers.get("link") ?? "")?.[1];
  }
  const javas = Object.keys(IMAGES);
  const release = imageRelease(tags, javas);
  return Promise.all(
    javas.map(async (java) => {
      const tag = `${release}-java${java}`;
      const digest = (await get(`${base}/v2/${name}/manifests/${tag}`, headers)).headers.get("docker-content-digest");
      return imageLine(java, tag, digest);
    }),
  );
}

async function main(asked) {
  const MODRINTH = "https://api.modrinth.com/v2/project";
  const NEOFORGE = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged";
  const [manifest, fabric, fabricInstaller, quilt, quiltInstaller, forge, neoForge, neoForgeOld, purpur, blueMap, fabricApi] = await Promise.all(
    [
      "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
      "https://meta.fabricmc.net/v2/versions/loader",
      "https://meta.fabricmc.net/v2/versions/installer",
      "https://meta.quiltmc.org/v3/versions/loader",
      "https://meta.quiltmc.org/v3/versions/installer",
      "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json",
      `${NEOFORGE}/neoforge`,
      `${NEOFORGE}/forge`,
      "https://api.purpurmc.org/v2/purpur",
      `${MODRINTH}/bluemap/version`,
      `${MODRINTH}/fabric-api/version`,
    ].map((url) => json(url)),
  );
  const releases = new Map(releasesOf(manifest));
  const versions = asked.length ? asked : [...new Set([releases.keys().next().value, ...Object.keys(MINECRAFT)])];
  const unknown = versions.filter((version) => !releases.has(version));
  if (unknown.length) throw new Error(`Mojang has no release called ${unknown.join(", ")}.`);
  versions.sort(compareVersions).reverse();

  const lines = { Fabric: [], Quilt: [], NeoForge: [], Forge: [], Paper: [], Purpur: [], Vanilla: [] };
  const javas = [];
  const needs = new Map();
  /** The newest map that runs on the Java of this version. Before 5.0 it is another program. */
  const mapFor = async (loader, version, java) => {
    if (compareVersions(version, FIRST_VERSION) < 0) return null;
    for (const one of modrinthOf(blueMap, loader, version)) {
      if (parseInt(one.version_number) < 5) continue;
      const { url } = one.files.find(({ primary }) => primary) ?? one.files[0];
      if (!needs.has(url)) needs.set(url, javaOf(Buffer.from(await (await get(url)).arrayBuffer())));
      if (needs.get(url) <= java) return one;
    }
    return null;
  };
  for (const version of versions) {
    const { javaVersion } = await json(releases.get(version));
    const java = Number(javaVersion.majorVersion);
    javas.push(`  "${version}": ${java},`);
    const add = async (type, loader, more = {}, mapLoader = type.toLowerCase()) => {
      if (loader === null) return console.error(`Left out: ${type} ${version}, nothing stable`);
      lines[type].push(lineOf(version, { loader, map: mapLoader && (await mapFor(mapLoader, version, java)), ...more }));
    };
    await add("Forge", forgeOf(forge, version));
    if (compareVersions(version, FIRST_VERSION) < 0) continue;
    if ((await listOf(`https://meta.fabricmc.net/v2/versions/loader/${version}`)).length) await add("Fabric", loaderOf(fabric), { installer: loaderOf(fabricInstaller), fabricApi: modrinthOf(fabricApi, "fabric", version)[0] ?? null });
    if ((await listOf(`https://meta.quiltmc.org/v3/versions/loader/${version}`)).length) await add("Quilt", loaderOf(quilt), { installer: loaderOf(quiltInstaller) });
    await add("NeoForge", neoForgeOf(version === "1.20.1" ? neoForgeOld : neoForge, version));
    await add("Paper", paperOf(await listOf(`https://fill.papermc.io/v3/projects/paper/versions/${version}/builds`)));
    await add("Purpur", purpurIsReady(purpur, version) ? (await json(`https://api.purpurmc.org/v2/purpur/${version}/latest`)).build : null);
    lines.Vanilla.push(lineOf(version, {}));
  }

  console.log(`MINECRAFT\n${javas.join("\n")}\n\nIMAGES\n${(await images()).join("\n")}\n\nTABLE`);
  for (const [type, own] of Object.entries(lines)) console.log(`  ${type}: {\n${own.join("\n")}\n  },`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    // Nothing from outside may steer the terminal.
    console.error(error.message.replace(/[^\n -~]/g, "?"));
    process.exitCode = 1;
  });
}
