import { expect, test } from "vitest";
import type { ServerType } from "./contract.ts";
import { compareVersions, FIRST_VERSION, IMAGES, isTypedVersion, MINECRAFT, offeredVersions, SERVER_TYPES, TABLE, versionChange, versionRow } from "./minecraftVersions.ts";

const ROWS = SERVER_TYPES.flatMap((type) => Object.keys(TABLE[type]).map((version) => ({ type, version, row: versionRow(type, version)! })));
const EXACT = /^\d+(\.\d+)*$/;

test("every line has a Java and an image with a digest, and nothing in it is open", () => {
  expect(ROWS.length).toBeGreaterThan(60);
  for (const { type, version, row } of ROWS) {
    const name = `${type} ${version}`;
    expect(version, name).toMatch(/^\d+(\.\d+){1,2}$/);
    expect(IMAGES[row.java]?.tag, name).toMatch(new RegExp(`^\\d{4}\\.\\d+\\.\\d+-java${row.java}$`));
    expect(IMAGES[row.java].digest, name).toMatch(/^sha256:[0-9a-f]{64}$/);
    if (type === "Vanilla") expect(row.loader, name).toBeNull();
    else expect(row.loader, name).toMatch(EXACT);
    if (type === "Fabric" || type === "Quilt") expect(row.installer, name).toMatch(EXACT);
    else expect(row.installer, name).toBeNull();
    for (const file of [row.map, row.fabricApi]) if (file) expect([file.version, file.id], name).toEqual([expect.stringMatching(/^\d+\.\d+[\w.+-]*$/), expect.stringMatching(/^[A-Za-z0-9]{8}$/)]);
    if (row.map) expect(parseInt(row.map.version), name).toBeGreaterThanOrEqual(5);
    expect(row.fabricApi !== null, name).toBe(type === "Fabric");
  }
  expect(new Set(Object.values(IMAGES).map(({ digest }) => digest)).size).toBe(4);
  expect(JSON.stringify([TABLE, IMAGES, MINECRAFT])).not.toMatch(/latest|snapshot|beta|alpha|""|[*^~<>]/i);
});

test("each line has the Java of its version, and only Forge goes below 1.20.1", () => {
  const javas = { "1.12.2": 8, "1.16.5": 8, "1.18.2": 17, "1.20.1": 17, "1.20.4": 17, "1.20.6": 21, "1.21.11": 21, "26.1.2": 25, "26.4.1": 25 };
  expect(MINECRAFT).toMatchObject(javas);
  expect(ROWS.filter(({ version }) => compareVersions(version, FIRST_VERSION) < 0).map(({ type, version, row }) => [type, version, row.map])).toEqual(["1.19.2", "1.18.2", "1.16.5", "1.12.2"].map((version) => ["Forge", version, null]));
});

test("only the exact text of a line finds it", () => {
  expect(versionRow("Fabric", "26.4.1")).toMatchObject({ java: 25, installer: expect.any(String), offered: true });
  const wrong: [unknown, unknown][] = [
    ["Fabric", "1.16.5"], ["Paper", "26.4.1"], ["Bukkit", "1.20.1"], ["fabric", "1.20.1"], ["constructor", "name"], ["__proto__", "constructor"], ["Fabric", "constructor"], ["Fabric", "__proto__"],
    ...["1.20.1 ", " 1.20.1", "1.20.1\n", "25w44a", "LATEST", "SNAPSHOT", "", "1.20", "https://example.org/server.jar", ["1.20.1"], { version: "1.20.1" }, 26.3, null, undefined].map((version): [unknown, unknown] => ["Fabric", version]),
    [["Fabric"], "1.20.1"], [null, "1.20.1"], [{}, "1.20.1"],
  ];
  for (const [type, version] of wrong) expect(versionRow(type, version), JSON.stringify([type, version])).toBeNull();
});

test("what is not offered any more leaves the lists and keeps its line", () => {
  const all = offeredVersions();
  for (const type of SERVER_TYPES) expect(all[type], type).toEqual([...all[type]].sort((a, b) => compareVersions(b, a)));
  const line = TABLE.Forge["1.12.2"];
  line.offered = false;
  try {
    expect(offeredVersions().Forge).toEqual(all.Forge.filter((version) => version !== "1.12.2"));
    expect(versionRow("Forge", "1.12.2")).toMatchObject({ offered: false, loader: line.loader, java: 8 });
  } finally {
    line.offered = true;
  }
});

test("a world never goes to an older version, and asks before a newer one or another type", () => {
  const change = (from: string, to: string) => {
    const [a, b] = [from, to].map((one) => one.split(" ")).map(([type, version]) => ({ type: type as ServerType, version }));
    return versionChange(a, b);
  };
  expect(change("Fabric 1.21.11", "Fabric 1.21.11")).toBe("same");
  for (const to of ["Fabric 1.20.1", "Fabric 1.21.8", "Paper 1.21.8", "Fabric LATEST", "Fabric a.b.c", "Fabric 1.x.11", "Fabric "]) expect(change("Fabric 1.21.11", to), to).toBe("older");
  for (const to of ["Fabric 26.1.2", "Paper 1.21.11", "Vanilla 26.3"]) expect(change("Fabric 1.21.11", to), to).toBe("ask");
  // It never ran.
  expect(versionChange(null, { type: "Fabric", version: "1.20.1" })).toBe("same");
  // Nobody knows on what.
  expect(versionChange("unknown", { type: "Fabric", version: "1.20.1" })).toBe("ask");
  // Numbers, not letters.
  expect(change("Fabric 1.21.8", "Fabric 1.21.11")).toBe("ask");
  expect(change("Fabric 26.3", "Fabric 26.3.0")).toBe("same");
});

test("a typed version is two or three plain numbers from 1.7.10 on", () => {
  for (const good of ["1.7.10", "1.8", "1.12.2", "1.21", "26.4.1", "26.0"]) expect(isTypedVersion(good), good).toBe(true);
  const bad = ["1.7.9", "1.7", "1", [1, 2, 3, 4].join("."), "LATEST", "SNAPSHOT", "25w44a", "1.20.1 ", " 1.20.1", "1.20.1\n", "1.20.1-rc1", "1.020.1", "+1.20", "1..2", ".1.8", "1.20.", "1e3.1", "\u0661.\u0662\u0660", "9999.1", "https://example.org", "", null, 1.2, ["1.20.1"], {}];
  for (const one of bad) expect(isTypedVersion(one), JSON.stringify(one)).toBe(false);
});
