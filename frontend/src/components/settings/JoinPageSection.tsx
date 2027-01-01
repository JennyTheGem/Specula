import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { JoinNote, Server } from "../../api";
import { isWaitHours, JOIN_NOTES, JOIN_TEXTS, WAIT_LIMITS, type JoinText } from "../../api/joinPage";
import type { Language } from "../../api/pageTexts";
import Button, { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import type { SectionProps } from "../GeneralSettings";
import { NumberField } from "./fields";
import JoinPreview from "./JoinPreview";
import LookFields from "./LookFields";
import { OwnTextField, OwnTextsHead } from "./OwnTexts";
import "../../joinSettings.css";

const LONG: JoinText[] = ["intro", "sent"];

type Props = Pick<SectionProps<"join">, "values" | "onChange"> & {
  server: Pick<Server, "id" | "name" | "accent" | "icon">;
  /** The bot takes /whitelist for this server. */
  whitelist: boolean;
};

/** How the whitelist page of one server looks and what it says. */
export default function JoinPageSection({ values, onChange, server, whitelist }: Props) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<Language>(i18n.resolvedLanguage === "de" ? "de" : "en");
  const [waitUsed, setWaitUsed] = useState(false);
  const { links, waitHours, look, note, texts } = values;
  // The preview and the grey texts show the only way in that is on.
  const byLink = links && !whitelist;

  // Specula's own text in that language, with the placeholders as they are typed.
  const lng = { lng: language };
  const builtIn: Record<JoinText, string> = {
    heading: t("join.title", { ...lng, server: "{server}" }),
    intro: byLink ? t("join.hintLink", lng) : t("join.hint", { ...lng, discord: "{name}" }),
    question: t("join.note", lng),
    button: t("join.send", lng),
    sent: t(byLink ? "join.sentLinkHint" : "join.sentHint", { ...lng, server: "{server}" }),
  };
  const textField = (key: JoinText) => (
    <OwnTextField
      label={t(`joinPage.${key}`)}
      language={language}
      value={texts[language][key]}
      placeholder={builtIn[key]}
      limit={JOIN_TEXTS[key]}
      long={LONG.includes(key)}
      onChange={(text) => onChange({ texts: { ...texts, [language]: { ...texts[language], [key]: text } } })}
    />
  );

  return (
    <div className="settings joinSettings">
      <div className="joinSettings__body">
        <div className="stack">
          <Field label={t("links.title")} hint={t("joinPage.linksHint")} layout="inline">
            <Switch checked={links} onCheckedChange={(on) => onChange({ links: on })} />
          </Field>
          {/* A wrong one stays in sight, or nothing would say why Save does nothing. Once used it stays too, it may have the focus or the pointer. */}
          {(whitelist || waitUsed || !isWaitHours(waitHours)) && (
            <div className="joinSettings__wait" onFocus={() => setWaitUsed(true)} onPointerDown={() => setWaitUsed(true)}>
              <NumberField strict label={t("joinPage.wait")} hint={t("joinPage.waitHint")} value={waitHours} limits={WAIT_LIMITS} error={isWaitHours(waitHours) ? undefined : t("game.range", WAIT_LIMITS)} onChange={(next) => onChange({ waitHours: next })} />
            </div>
          )}
          <LookFields serverId={server.id} page="join" value={look} formLabel={t("joinPage.form")} onChange={(next) => onChange({ look: next })} />
          <OwnTextsHead language={language} onLanguage={setLanguage} hint={t("joinPage.textsHint")} />
          {textField("heading")}
          {textField("intro")}
          <Field label={t("joinPage.note")} hint={`${t(`joinPage.noteHints.${note}`)} ${t("joinPage.noteFor")}`}>
            <Button.Group type="switcher" tone="field" value={note} onValueChange={(next) => onChange({ note: next as JoinNote })}>
              {JOIN_NOTES.map((one) => (
                <Button key={one} value={one}>
                  {t(`joinPage.notes.${one}`)}
                </Button>
              ))}
            </Button.Group>
          </Field>
          {note !== "off" && textField("question")}
          {textField("button")}
          {textField("sent")}
        </div>
        <JoinPreview byLink={byLink} page={values} server={server} language={language} />
      </div>
    </div>
  );
}
