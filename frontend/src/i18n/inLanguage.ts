import i18next, { createInstance } from "i18next";

import type { Language } from "../api/pageTexts";

const make = (lng: Language) => {
  const { resources, supportedLngs, interpolation } = i18next.options;
  const own = createInstance();
  void own.init({ lng, resources, supportedLngs, interpolation, fallbackLng: "en", initAsync: false });
  return own;
};
const made = new Map<Language, ReturnType<typeof make>>();

/** The texts in a language other than the page's, for a preview. It leaves the picked language alone. */
export const inLanguage = (lng: Language) => made.get(lng) ?? made.set(lng, make(lng)).get(lng)!;
