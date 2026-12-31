import type { TFunction } from "i18next";
import { useState } from "react";

import { compareVersions, FIRST_VERSION, versionChange } from "../../shared/minecraftVersions.ts";
import type { Server, ServerType, SetupInfo } from "./api";

type Pair = { type: ServerType; version: string };

/** The version for another type: the same, else the next older one, else its oldest. Never older than `from`, what the world ran on. Undefined when it has none like that. */
export function versionFor(versions: string[], wanted: string, from = "0") {
  const fits = versions.filter((version) => compareVersions(version, from) >= 0).sort((a, b) => compareVersions(b, a));
  return fits.find((version) => compareVersions(version, wanted) <= 0) ?? fits.at(-1);
}

/** What a server can be listed with, newest first: also what it runs or has saved, when that is not offered any more. */
export const versionsOf = (host: SetupInfo, type: ServerType, ...own: Pair[]) =>
  [...new Set([...(host.versions[type] ?? []), ...own.filter((one) => one.type === type).map(({ version }) => version)])].sort((a, b) => compareVersions(b, a));

/** Whether the settings may ask for this. What is offered can change while the page is open. */
export const canChangeTo = (host: SetupInfo, server: Server, saved: Pair, { type, version }: Pair) => versionsOf(host, type, saved, server).includes(version) && versionChange(server.world, { type, version }) !== "older";

/** Follows the type with the version, and remembers which one was wanted: back at a type that has it, it is there again. */
export function useVersionPick({ type, version }: Pair) {
  const [last, setLast] = useState<(Pair & { from: string }) | null>(null);
  // Not after another pick, or once the change was taken back.
  const moved = last?.type === type && last.version === version ? last : null;
  const wanted = moved?.from ?? version;
  return {
    /** The version of another type, or undefined when it has none. */
    follow(next: ServerType, versions: string[], from?: string) {
      const found = versionFor(versions, wanted, from);
      setLast(found === undefined || found === wanted ? null : { type: next, version: found, from: wanted });
      return found;
    },
    /** Someone picked a version: from then on that one is wanted. */
    forget: () => setLast(null),
    note: (t: TFunction) => (moved ? t("setup.versionMoved", { type, from: moved.from, to: version }) : t(isUnsafe(version) ? "setup.versionUnsafe" : "setup.versionHint")),
  };
}

export const isUnsafe = (version: string) => compareVersions(version, FIRST_VERSION) < 0;
