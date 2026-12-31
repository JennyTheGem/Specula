import type { Backup } from "./api";

const DAY = 24 * 60 * 60_000;

/** When a backup was made, as every text names it. */
export const backupTime = (at: number, language?: string) => new Date(at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });

/**
 * What stays after a new backup, newest first. One by hand takes the place of another by hand from the last day, so pressing the button
 * again and again never costs the old ones: at most one older than a day goes per day, and never the last of them, so one more than `keep` can stay.
 * `fewer`: someone just chose to keep fewer.
 */
export function backupsAfter(made: Backup, before: Backup[], keep: number, fewer = false): Backup[] {
  const all = [made, ...before];
  if (made.automatic || fewer || all.length <= keep) return all.slice(0, keep);
  // Also when the clock was set back.
  const isOld = ({ at }: Backup) => Math.abs(made.at - at) >= DAY;
  const replaced = before.findLast((backup) => !backup.automatic && !isOld(backup));
  if (replaced) return all.filter((backup) => backup !== replaced);
  return before.length === 1 || before.filter(isOld).length === 1 ? all : all.slice(0, -1);
}
