import { useTranslation } from "react-i18next";

import { formatDuration } from "./beyond/format/formatters";

const MINUTE = 60_000;

/** Ms as hours and minutes. */
export function usePlaytime() {
  const { t, i18n } = useTranslation();
  return (ms: number) => (ms < MINUTE ? t("player.underMinute") : formatDuration(Math.floor(ms / MINUTE) * 60, { locale: i18n.resolvedLanguage }));
}
