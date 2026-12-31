import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { RULE_FROM, RULE_KEYS } from "../../../../shared/gameRules.ts";
import type { WorldRules } from "../../api";
import { LIMITS } from "../../api/game";
import type { SectionProps } from "../GeneralSettings";
import { Fact, NumberField, SwitchField } from "./fields";
import { gameError } from "./gameErrors";
import { timeOf } from "./timeOf";

type Props = Pick<SectionProps<"rules">, "saved" | "values" | "onChange"> & {
  server: Parameters<typeof timeOf>[1];
  /** The version in the draft. A rule it does not have is a fact with the reason, never a switch. */
  version: string;
};

export default function RulesSection({ server, version, saved, values, onChange }: Props) {
  const { t } = useTranslation();
  const { sleepPercent } = values;
  const wrongPercent = gameError(t, "rules", "sleepPercent", sleepPercent);
  const time = (key: keyof WorldRules) => timeOf(key, server, version);
  // A wrong number without its field would hold up the save, and nobody could mend it.
  const isStuck = time("sleepPercent") === "missing" && wrongPercent !== undefined && sleepPercent !== saved.sleepPercent;
  useEffect(() => {
    if (isStuck) onChange({ sleepPercent: saved.sleepPercent });
  }, [isStuck, saved.sleepPercent, onChange]);
  // A newer backend can send rules this page does not know.
  const someWait = RULE_KEYS.some((key) => Object.hasOwn(values, key) && timeOf(key, server, version) === "restart");
  const rule = (key: keyof WorldRules, hint: string | undefined, control: (hint?: string) => ReactNode) => {
    const when = time(key);
    if (when !== "missing") return control(when === "restart" ? [hint, t("game.afterRestart")].filter(Boolean).join(" ") : hint);
    // Only the rules of RULE_FROM can be missing.
    const late = key as keyof typeof RULE_FROM;
    return (
      <Fact label={t(`game.${late}`)} hint={t(`game.${late}Missing`, { version: RULE_FROM[late] })}>
        {t("game.missing")}
      </Fact>
    );
  };
  const toggle = (key: Exclude<keyof WorldRules, "sleepPercent">, hint?: string) =>
    rule(key, hint, (shown) => <SwitchField label={t(`game.${key}`)} hint={shown} value={values[key]} onChange={(on) => onChange({ [key]: on })} />);

  return (
    <section className="settings" aria-labelledby="settings-rules">
      <h2 id="settings-rules">{t("game.rules")}</h2>
      <p className="settings__note">{t(someWait ? "game.rulesHintSome" : "game.rulesHint")}</p>
      {toggle("keepInventory")}
      {toggle("mobGriefing", t("game.mobGriefingHint"))}
      {toggle("fireSpread")}
      {toggle("dayNight", t("game.dayNightHint"))}
      {toggle("weather", t("game.weatherHint"))}
      {toggle("phantoms", t("game.phantomsHint"))}
      {rule("sleepPercent", t("game.sleepPercentHint"), (shown) => (
        <NumberField label={t("game.sleepPercent")} hint={shown} limits={LIMITS.sleepPercent} value={sleepPercent} error={wrongPercent} onChange={(next) => onChange({ sleepPercent: next })} />
      ))}
    </section>
  );
}
