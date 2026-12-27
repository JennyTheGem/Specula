import { useId } from "react";
import { useTranslation } from "react-i18next";

import { gameText, MAX_TEXT, STANDARD_STEPS, standardText, timeText, type Announce } from "../../countdown";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { plus } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";
import DropdownMenu from "../beyond/primitives/dropdownMenu";
import Field from "../beyond/primitives/field";
import FilterChips from "../beyond/primitives/filterChips";
import Input from "../beyond/primitives/input";
import Select from "../beyond/primitives/select";

const CHOICES = [1800, 1200, 900, 600, 300, 180, 120, 60, 30, 20, 15, 10, 5, 4, 3, 2, 1];
const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "de", label: "Deutsch" },
];
// What each text's example counts from.
const TEXTS = [
  ["start", 1800],
  ["countdown", 60],
  ["cancelled", undefined],
] as const;

/** What the chat says before a restart, a stop or a backup. */
export default function AnnounceSection({ value, onChange }: { value: Announce; onChange: (value: Announce) => void }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { steps, language } = value;
  const edit = (patch: Partial<Announce>) => onChange({ ...value, ...patch });
  const name = (seconds: number) => timeText(seconds, i18n.resolvedLanguage);
  const free = CHOICES.filter((seconds) => !steps.includes(seconds));
  const standard = steps.join() === STANDARD_STEPS.join();

  return (
    <section className="settings" aria-labelledby={`${id}title`}>
      <h2 id={`${id}title`}>{t("countdown.settings.title")}</h2>
      <Field label={t("countdown.settings.language")} hint={t("countdown.settings.languageHint")} layout="inline">
        <Select value={language} options={LANGUAGES} onValueChange={(next) => edit({ language: next as Announce["language"] })} />
      </Field>
      <div className="settings__row announceSteps" role="group" aria-labelledby={`${id}steps`} aria-describedby={`${id}stepsHint`}>
        <div>
          <h3 id={`${id}steps`}>{t("countdown.settings.steps")}</h3>
          <p id={`${id}stepsHint`}>{t("countdown.settings.stepsHint")}</p>
        </div>
        <FilterChips
          removable
          clearable={false}
          aria-labelledby={`${id}steps`}
          options={steps.map((seconds) => ({ value: String(seconds), label: name(seconds) }))}
          value={steps.map(String)}
          onValueChange={(left) => edit({ steps: left.map(Number) })}
          removeLabel={(step) => t("countdown.settings.removeStep", { step })}
          removedLabel={(step) => t("countdown.settings.removedStep", { step })}
        />
        <div className="announceSteps__actions">
          <DropdownMenu items={free.map((seconds) => ({ id: String(seconds), label: name(seconds), onSelect: () => edit({ steps: [...steps, seconds].sort((a, b) => b - a) }) }))}>
            <Button size="sm" tone="secondary" icon={<DrawnIcon icon={plus} dashed={!free.length} />} disabled={!free.length} focusableWhenDisabled>
              {t("countdown.settings.addStep")}
            </Button>
          </DropdownMenu>
          <Button size="sm" tone="ghost" disabled={standard} focusableWhenDisabled onClick={() => edit({ steps: STANDARD_STEPS })}>
            {t("countdown.settings.reset")}
          </Button>
        </div>
      </div>
      <div className="settings__row announceTexts">
        <p>{t("countdown.settings.textsHint")}</p>
        {TEXTS.map(([text, seconds]) => (
          <Field
            key={text}
            label={t(`countdown.settings.${text}`)}
            hint={
              <>
                {t("countdown.settings.reads")} <span lang={language}>{gameText(value, text, "restart", seconds)}</span>
              </>
            }
          >
            <Input value={value[text]} placeholder={standardText(language, text)} maxLength={MAX_TEXT} autoComplete="off" lang={language} onChange={(e) => edit({ [text]: e.target.value })} />
          </Field>
        ))}
      </div>
    </section>
  );
}
