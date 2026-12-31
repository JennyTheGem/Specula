import { expect, test } from "vitest";
import { MINECRAFT, SERVER_TYPES, TABLE, versionRow } from "../../../shared/minecraftVersions.ts";
import type { ServerType } from "../../../shared/contract.ts";
import saved from "./savedTemplates.json" with { type: "json" };
import { buildTemplate, heapOf, LABELS, readLabels, readWanted, type Wanted } from "./template.ts";

const PORTS = { from: 25565, to: 25599 };
const INSTALL = { project: "specula", timeZone: "Europe/Berlin" };
const wantedOf = (type: ServerType, version: string, more: Partial<Wanted> = {}): Wanted => {
  const { loader, installer } = versionRow(type, version)!;
  return { id: "survival", type, version, loader, installer, map: false, memory: 6, cpu: 2, port: 25570, ...more };
};
const good = wantedOf("Fabric", "1.21.11");
const fieldOf = (value: unknown) => {
  try {
    readWanted(value, PORTS);
  } catch (error) {
    return (error as { field: string }).field;
  }
  return "taken";
};

test("the whole request is the saved one, for each type with and without a map", () => {
  const built = Object.keys(saved.servers).map((name) => {
    const [, type, version, map] = /^(\w+) ([\d.]+)( with a map)?$/.exec(name)!;
    const { hash, ...request } = buildTemplate(readWanted(wantedOf(type as ServerType, version, { map: Boolean(map) }), PORTS), INSTALL);
    return [name, { hash, ...request }];
  });
  const whole = Object.entries(saved.servers).map(([name, own]) => [name, { ...saved.common, hash: own.Labels["specula.template"], container: { ...saved.common.container, ...own } }]);
  // toStrictEqual: a field that is undefined counts too.
  expect(Object.fromEntries(built)).toStrictEqual(Object.fromEntries(whole));
  expect(new Set(Object.keys(saved.servers).map((name) => name.split(" ")[0]))).toEqual(new Set(SERVER_TYPES));
});

test("every line of the table is taken, with its image by digest and exact numbers only", () => {
  let maps = 0;
  for (const type of SERVER_TYPES) {
    for (const version of Object.keys(TABLE[type])) {
      for (const map of TABLE[type][version].map ? [false, true] : [false]) {
        const { container } = buildTemplate(readWanted(wantedOf(type, version, { map }), PORTS), INSTALL);
        expect(container.Image).toMatch(/^itzg\/minecraft-server@sha256:[\da-f]{64}$/);
        expect(container.Env.join("\n")).not.toMatch(/latest|recommended|undefined|null/i);
        const mods = container.Env.find((line) => line.startsWith("MODRINTH_PROJECTS="));
        if (map) maps++;
        expect(mods).toMatch(map ? (type === "Fabric" ? /=swbUV1cr:\w{8},P7dR8mSH:\w{8}$/ : /=swbUV1cr:\w{8}$/) : /=$/);
      }
    }
  }
  expect(maps).toBeGreaterThan(30);
  expect(Object.keys(MINECRAFT).length).toBeGreaterThan(10);
});

test("Java gets a fifth less, and at least 1 GB less, than the container", () => {
  expect([2, 4, 6, 16].map(heapOf)).toEqual([1024, 3072, 4915, 13107]);
});

test("without a limit the container gets all cores", () => {
  expect(buildTemplate({ ...good, cpu: null }, INSTALL).container.HostConfig.NanoCpus).toBe(0);
});

test("each field is checked by itself", () => {
  expect(fieldOf(good)).toBe("taken");
  const bad: [keyof Wanted, unknown[]][] = [
    ["id", ["", "../x", "a/b", "Survival", "a".repeat(200), "a\0", "a\n", ["survival"], null, 1]],
    ["type", ["fabric", "Custom", "constructor", "__proto__", ["Fabric"], null]],
    ["version", ["1.21.10", "latest", "26.4.2", "constructor", ["1.21.11"], null]],
    ["loader", ["latest", "LATEST", "0.20", "0.20.1.1000", "0.20.x", ">=0.20.1", "0.20.1 ", "0.20.1\n", "https://example.org/a.jar", "../a.jar", "00.1.1", "", null, 0.2, ["0.20.1"]]],
    ["installer", ["latest", "2.0", "/data/a.jar", "2.0.1\nEULA=FALSE", null]],
    ["map", ["true", 1, null]],
    ["memory", ["6", 1, 0, -6, 2.5, 1e9, NaN, Infinity, null]],
    ["cpu", ["2", 0, -1, 0.5, 1e9, NaN]],
    ["port", ["25570", 25564, 25600, 25570.5, 22, -1, null]],
  ];
  for (const [field, values] of bad) for (const value of values) expect(fieldOf({ ...good, [field]: value }), `${field} ${JSON.stringify(value)}`).toBe(field);
});

test("the loader is one of its own type, also one that the table no longer has", () => {
  const taken: [ServerType, string, string | null][] = [["Fabric", "1.21.11", "0.19.7"], ["Quilt", "1.21.11", "0.29.0"], ["NeoForge", "26.3", "26.3.0.1000"], ["NeoForge", "1.21.11", "21.11.1"], ["Forge", "1.21.11", "61.0.1"], ["Forge", "1.12.2", "14.23.5.2847"], ["Paper", "1.21.11", "99"], ["Purpur", "1.21.11", "2500"]];
  for (const [type, version, loader] of taken) expect(fieldOf(wantedOf(type, version, { loader })), type).toBe("taken");
  const refused: [ServerType, unknown][] = [["Vanilla", "1.0.0"], ["Vanilla", ""], ["Paper", "1.21.11"], ["Paper", "0"], ["Purpur", "LATEST"], ["Forge", "RECOMMENDED"], ["NeoForge", "21.11"], ["NeoForge", "21.11.48-beta"]];
  for (const [type, loader] of refused) expect(fieldOf(wantedOf(type, "1.21.11", { loader: loader as string })), type).toBe("loader");
  expect(fieldOf(wantedOf("Paper", "1.21.11", { installer: "1.0.0" }))).toBe("installer");
  expect(fieldOf(wantedOf("Vanilla", "1.21.11", { map: true }))).toBe("map");
  expect(fieldOf(wantedOf("Forge", "1.12.2", { map: true }))).toBe("map");
});

test("a field nobody knows, a missing one and anything but an object", () => {
  for (const field of ["Privileged", "Image", "Binds", "Mounts", "Env", "HostConfig", "java", "constructor", "toString"]) expect(fieldOf({ ...good, [field]: undefined })).toBe(field);
  expect(fieldOf(JSON.parse(`{"__proto__": {"memory": 6}, ${JSON.stringify(good).slice(1)}`))).toBe("__proto__");
  expect(fieldOf({ ...good, "a\nb: c": 1 })).toBe("a?b??c");
  for (const field of Object.keys(good)) {
    const { [field as "id"]: _, ...rest } = good;
    expect(fieldOf(rest)).toBe(field);
  }
  // From the prototype is not from the call.
  expect(fieldOf(Object.create(good))).toBe("id");
  for (const value of [null, undefined, [], "a", 1, true]) expect(fieldOf(value)).toBe("body");
});

test("the labels tell what it was made from and whether today's template is another one", () => {
  const { container, hash } = buildTemplate(good, INSTALL);
  expect(readLabels(container.Labels, INSTALL, PORTS)).toEqual({ wanted: good, hash, outdated: false });
  // Another time zone makes another container.
  expect(readLabels(container.Labels, { ...INSTALL, timeZone: "UTC" }, PORTS)).toEqual({ wanted: good, hash, outdated: true });
  expect(readLabels({ ...container.Labels, [LABELS.template]: "f".repeat(64) }, INSTALL, PORTS).outdated).toBe(true);
  expect(readLabels({ ...container.Labels, [LABELS.template]: "a secret" }, INSTALL, PORTS)).toEqual({ wanted: good, hash: null, outdated: true });
  for (const text of [undefined, "", "{", "null", '{"id":"survival"}', JSON.stringify({ ...good, port: 1 })]) expect(readLabels({ ...container.Labels, [LABELS.wanted]: text }, INSTALL, PORTS)).toEqual({ wanted: null, hash, outdated: true });
});
