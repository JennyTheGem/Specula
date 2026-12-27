import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import de from "./de.json";
import en from "./en.json";

const sync = () => {
  document.documentElement.lang = i18n.resolvedLanguage ?? "en";
};
i18n.on("languageChanged", sync);

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en }, de: { translation: de } },
    supportedLngs: ["en", "de"],
    load: "languageOnly",
    fallbackLng: "en",
    // A picked language wins, else the browser's.
    detection: { order: ["localStorage", "navigator"], caches: ["localStorage"], lookupLocalStorage: "specula-language" },
    initAsync: false,
    interpolation: { escapeValue: false },
  });
sync();

export default i18n;
