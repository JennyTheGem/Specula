import { deflateRawSync } from "node:zlib";
import { expect, test } from "vitest";

import { forgeOf, imageLine, imageRelease, javaOf, lineOf, loaderOf, modrinthOf, neoForgeOf, paperOf, purpurIsReady, releasesOf } from "./minecraft-versions.mjs";

const four = (...numbers) => numbers.join(".");

test("only releases of Minecraft count", () => {
  const versions = [
    { id: "26.4.1", type: "release", url: "u1" },
    { id: "26.4.1-rc-4", type: "snapshot", url: "u2" },
    { id: "25w44a", type: "snapshot", url: "u3" },
    { id: "1.20.1", type: "release", url: "u4" },
    { id: "b1.7.3", type: "old_beta", url: "u5" },
  ];
  expect(releasesOf({ versions })).toEqual([["26.4.1", "u1"], ["1.20.1", "u4"]]);
});

test("the newest stable loader, by number and in any order", () => {
  expect(loaderOf([{ version: "0.21.0", stable: false }, { version: "0.9.5", stable: true }, { version: "0.20.1", stable: true }])).toBe("0.20.1");
  // Quilt has no such field.
  expect(loaderOf([{ version: "0.31.0-beta.9" }, { version: "0.24.0" }, { version: "0.30.2" }])).toBe("0.30.2");
  expect(loaderOf([{ version: "0.31.0-beta.9" }])).toBeNull();
});

test("Forge counts only when it is recommended", () => {
  const promos = { "1.20.1-recommended": "47.4.32", "1.20.1-latest": "47.4.40", "26.4.1-latest": "68.0.4" };
  expect([forgeOf({ promos }, "1.20.1"), forgeOf({ promos }, "26.4.1"), forgeOf({ promos }, "1.20")]).toEqual(["47.4.32", null, null]);
});

test("NeoForge is found by its own numbers, without betas", () => {
  const versions = ["21.1.99", "21.1.269", "21.10.64", "21.0.167", "21.11.48", "21.11.49-beta", four(26, 1, 2, 130), four(26, 1, 2, 99), four(26, 3, 0, 119), `${four(26, 4, 1, 9)}-beta`];
  const of = (version) => neoForgeOf({ versions }, version);
  expect([of("1.21.1"), of("1.21"), of("1.21.11"), of("26.1.2"), of("26.3"), of("26.4.1")]).toEqual(["21.1.269", "21.0.167", "21.11.48", four(26, 1, 2, 130), four(26, 3, 0, 119), null]);
  expect(neoForgeOf({ versions: ["1.20.1-47.1.99", "1.20.1-47.1.106", "47.1.200"] }, "1.20.1")).toBe("47.1.106");
});

test("Paper only marked stable, Purpur only up to the version it calls current", () => {
  expect(paperOf([{ id: 94, channel: "BETA" }, { id: 9, channel: "STABLE" }, { id: 60, channel: "STABLE" }])).toBe("60");
  expect([paperOf([{ id: 94, channel: "BETA" }]), paperOf([])]).toEqual([null, null]);
  const list = { metadata: { current: "26.3" }, versions: ["1.21.11", "26.3", "26.4.1"] };
  expect(["1.21.11", "26.3", "26.4.1", "26.2"].map((version) => purpurIsReady(list, version))).toEqual([true, true, false, false]);
});

test("from Modrinth only releases for this loader and version, newest first", () => {
  const one = (id, more) => ({ id, version_type: "release", loaders: ["fabric"], game_versions: ["26.3"], date_published: "2026-01-01", ...more });
  const list = [one("old"), one("new", { date_published: "2026-02-01" }), one("beta", { version_type: "beta" }), one("forge", { loaders: ["forge"] }), one("other", { game_versions: ["26.2"] })];
  expect(modrinthOf(list, "fabric", "26.3").map(({ id }) => id)).toEqual(["new", "old"]);
});

/** A jar with these classes, as small as it gets. */
function jar(files) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const [name, java, packed] of files) {
    const plain = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, java + 44]);
    const data = packed ? deflateRawSync(plain) : plain;
    const head = Buffer.alloc(30);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt16LE(packed ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(head, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

test("the Java of a jar is the highest one of its classes", () => {
  expect(javaOf(jar([["a/A.class", 17, true], ["a/B.class", 21, false], ["a/C.class", 8, true], ["META-INF/versions/25/a/A.class", 25, true], ["readme.txt", 99, false]]))).toBe(21);
  expect(() => javaOf(Buffer.from("not found"))).toThrow("no jar");
});

test("the newest numbered release that has every Java", () => {
  const tags = ["latest", "java25", "2026.12.2-java25", "2026.12.2-java25-alpine", "2026.9.0-java8", "2026.9.0-java25", "2026.12.1-java8", "2026.12.1-java25"];
  expect(imageRelease(tags, ["8", "25"])).toBe("2026.12.1");
});

test("a line is ready to be put into the table", () => {
  expect(lineOf("26.3", { loader: "0.20.1", installer: "2.0.1", map: { version_number: "5.30-fabric", id: "a0AceKdM" } })).toBe('    "26.3": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.30-fabric", id: "a0AceKdM" }, fabricApi: null },');
});

test("a list that lies gets nothing into a line that is not a version, an id or a digest", () => {
  const map = { version_number: "5.30-fabric", id: "a0AceKdM" };
  const digest = `sha256:${"ab".repeat(32)}`;
  expect(imageLine("25", "2026.12.2-java25", digest)).toBe(`  25: { tag: "2026.12.2-java25", digest: "${digest}" },`);
  for (const evil of ['1" + run() + "', "1.0\u001b[2K", "1.0\n", "", "latest", "${run()}", undefined]) {
    const lines = [{ loader: evil }, { installer: evil }, { map: { ...map, version_number: evil } }, { map: { ...map, id: evil } }, { fabricApi: { ...map, id: evil } }];
    // What is missing in a line means that there is none.
    for (const line of lines.slice(evil === undefined ? 2 : 0)) expect(() => lineOf("26.3", line), JSON.stringify(line)).toThrow("unexpected");
    expect(() => imageLine("25", evil, digest)).toThrow("unexpected");
    expect(() => imageLine("25", "2026.12.2-java25", `${digest}${evil}`.slice(evil ? 0 : 1))).toThrow("unexpected");
  }
});
