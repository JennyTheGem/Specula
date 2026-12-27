import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { isKeep, KEEP_LIMITS } from "../../serverRules";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import type { SectionProps } from "../GeneralSettings";
import { NumberField } from "./fields";

export default function BackupsSection({ server, saved, values, onChange }: SectionProps<"backups">) {
  const { t } = useTranslation();
  const { keep } = values;
  // The new backup takes one of the places.
  const gone = isKeep(keep) && keep < saved.keep ? Math.max(0, server.backups.length + 1 - keep) : 0;

  return (
    <section className="settings" aria-labelledby="settings-backups">
      <h2 id="settings-backups">{t("backups.title")}</h2>
      <NumberField label={t("settings.server.keep")} hint={t("settings.server.keepHint")} value={keep} limits={KEEP_LIMITS} error={isKeep(keep) ? undefined : t("game.range", KEEP_LIMITS)} onChange={(next) => onChange({ keep: next })} />
      <Alert tone="warning" open={gone > 0}>
        {t("settings.server.keepGone", { count: gone })}
      </Alert>
      <p className="settings__row settings__more">
        {t("settings.server.keepSchedule")}{" "}
        <Button asChild tone="link" className="roomyLink">
          <Link to={`/servers/${server.id}/settings/schedule`}>{t("settings.server.toSchedule")}</Link>
        </Button>
      </p>
    </section>
  );
}
