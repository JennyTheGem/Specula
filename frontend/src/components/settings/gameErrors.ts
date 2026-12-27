import type { TFunction } from "i18next";

import type { Game } from "../../api";
import { isGameValue, LIMITS } from "../../api/game";

/** What is wrong with a value, in words. */
export function gameError(t: TFunction, section: keyof Game, key: string, value: unknown) {
  if (isGameValue(section, key, value)) return undefined;
  if (Object.hasOwn(LIMITS, key)) return t("game.range", LIMITS[key as keyof typeof LIMITS]);
  return t(key === "resourcePack" ? "game.resourcePackError" : "game.messageError");
}

/** The same for each changed field of a section. */
export const gameErrors = <Section extends keyof Game>(t: TFunction, section: Section, changes: Partial<Game[Section]> = {}) =>
  Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, gameError(t, section, key, value)])) as { [Key in keyof Game[Section]]?: string };
