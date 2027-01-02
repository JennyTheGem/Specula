import { expect, test } from "vitest";

import type { Backup } from "./api";
import { backupsAfter, backupSize } from "./backups";

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 27, 12);
const made = (hoursAgo: number, automatic = false): Backup => ({ id: `${automatic ? "a" : "h"}${hoursAgo}`, at: NOW - hoursAgo * HOUR, size: 1, automatic, ran: null });
const nightly = (count: number) => Array.from({ length: count }, (_, i) => made(8 + i * 24, true));
const ids = (backups: Backup[]) => backups.map(({ id }) => id);
/** Presses the button this often, a minute apart. */
const press = (backups: Backup[], times: number, keep: number) => {
  for (let i = times; i > 0; i--) backups = backupsAfter(made(i / 60), backups, keep);
  return backups;
};

test("a small backup has its size in MB, and none has 0", () => {
  const sizes = [0, 3 / 1024, 0.4, 1023 / 1024, 1023.6 / 1024, 1.44, 12];
  expect(sizes.map((size) => backupSize(size, "en"))).toEqual(["1 MB", "3 MB", "410 MB", "1023 MB", "1 GB", "1.4 GB", "12 GB"]);
  expect(backupSize(1.44, "de")).toBe("1,4 GB");
});

test("pressing the button again and again costs one old backup at most", () => {
  const old = nightly(7);
  expect(ids(press(old, 50, 10)).filter((id) => id[0] === "a")).toEqual(ids(old));
  const full = nightly(10);
  const after = press(full, 50, 10);
  expect(after).toHaveLength(10);
  expect(ids(after).slice(1)).toEqual(ids(full.slice(0, 9)));
});

test("the last backup from before today stays, with room for one more", () => {
  const after = press([made(30)], 20, 1);
  expect(ids(after)).toEqual([`h${1 / 60}`, "h30"]);
  expect(ids(press(nightly(1), 20, 1))).toEqual([`h${1 / 60}`, "a8"]);
});

test("a clock that was set back costs one at most", () => {
  const ahead = [-72, -48, -24, -23, -1].map((hours) => made(hours)).toSorted((a, b) => b.at - a.at);
  const left = ids(press([...ahead, ...nightly(5)], 12, 10));
  expect(ids([...ahead, ...nightly(5)]).filter((id) => !left.includes(id)).length).toBeLessThanOrEqual(2);
});

test("by hand once a day it never grows past one more than chosen", () => {
  for (const keep of [1, 2, 10]) {
    let backups: Backup[] = [];
    for (let day = 40; day >= 0; day--) {
      backups = backupsAfter(made(day * 24.5), backups, keep);
      expect(backups.length).toBeLessThanOrEqual(keep + 1);
    }
    expect(backups[0].id).toBe("h0");
    expect(backups.length).toBeGreaterThanOrEqual(keep);
  }
});

test("a planned backup keeps the newest, and so does the first one after choosing fewer", () => {
  const old = nightly(10);
  expect(ids(backupsAfter(made(0, true), old, 10))).toEqual(["a0", ...ids(old.slice(0, 9))]);
  expect(ids(backupsAfter(made(0), old, 3, true))).toEqual(["h0", ...ids(old.slice(0, 2))]);
  expect(backupsAfter(made(0), nightly(1), 5)).toHaveLength(2);
});
