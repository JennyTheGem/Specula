import { useTranslation } from "react-i18next";

import type { WorldRules } from "../../api";
import { LIMITS } from "../../api/game";
import { NumberField, SwitchField } from "./fields";
import { gameError } from "./gameErrors";

type Props = { values: WorldRules; onChange: (patch: Partial<WorldRules>) => void };

export default function RulesSection({ values, onChange }: Props) {
  const { t } = useTranslation();
  const toggle = (key: Exclude<keyof WorldRules, "sleepPercent">, hint?: string) => <SwitchField label={t(`game.${key}`)} hint={hint} value={values[key]} onChange={(on) => onChange({ [key]: on })} />;

  return (
    <section className="settings" aria-labelledby="settings-rules">
      <h2 id="settings-rules">{t("game.rules")}</h2>
      <p className="settings__note">{t("game.rulesHint")}</p>
      {toggle("keepInventory")}
      {toggle("mobGriefing", t("game.mobGriefingHint"))}
      {toggle("fireSpread")}
      {toggle("dayNight", t("game.dayNightHint"))}
      {toggle("weather", t("game.weatherHint"))}
      {toggle("phantoms", t("game.phantomsHint"))}
      <NumberField label={t("game.sleepPercent")} hint={t("game.sleepPercentHint")} limits={LIMITS.sleepPercent} value={values.sleepPercent} error={gameError(t, "rules", "sleepPercent", values.sleepPercent)} onChange={(sleepPercent) => onChange({ sleepPercent })} />
    </section>
  );
}
