import { useTranslation } from "react-i18next";

import LanguageSwitcher from "./beyond/primitives/languageSwitcher";

const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
];

export default function LanguagePicker() {
  const { t, i18n } = useTranslation();
  return (
    <LanguageSwitcher
      languages={LANGUAGES}
      value={i18n.resolvedLanguage ?? "en"}
      onValueChange={(code) => i18n.changeLanguage(code)}
      label={t("language.label")}
      successLabel={t("language.changed")}
      errorLabel={t("language.failed")}
    />
  );
}
