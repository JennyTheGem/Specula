import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Server } from "../../api";
import { JOIN_TEXTS, type JoinText } from "../../api/joinPage";
import type { Language } from "../../api/pageTexts";
import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import type { SectionProps } from "../GeneralSettings";
import JoinPreview from "./JoinPreview";
import LookFields from "./LookFields";
import { OwnTextField, OwnTextsHead } from "./OwnTexts";
import "../../joinSettings.css";

const LONG: JoinText[] = ["intro", "sent"];

type Props = Pick<SectionProps<"join">, "values" | "onChange"> & { server: Pick<Server, "id" | "name" | "accent"> };

/** How the whitelist page of one server looks and what it says. */
export default function JoinPageSection({ values, onChange, server }: Props) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<Language>(i18n.resolvedLanguage === "de" ? "de" : "en");
  const { look, askNote, texts } = values;

  // Specula's own text in that language, with the placeholders as they are typed.
  const lng = { lng: language };
  const builtIn: Record<JoinText, string> = {
    heading: t("join.title", { ...lng, server: "{server}" }),
    intro: t("join.hint", { ...lng, discord: "{name}" }),
    question: t("join.note", lng),
    button: t("join.send", lng),
    sent: t("join.sentHint", { ...lng, server: "{server}" }),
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
          <LookFields serverId={server.id} page="join" value={look} formLabel={t("joinPage.form")} onChange={(next) => onChange({ look: next })} />
          <OwnTextsHead language={language} onLanguage={setLanguage} hint={t("joinPage.textsHint")} />
          {textField("heading")}
          {textField("intro")}
          <Field label={t("joinPage.askNote")} hint={t("joinPage.askNoteHint")} layout="inline">
            <Switch checked={askNote} onCheckedChange={(on) => onChange({ askNote: on })} />
          </Field>
          {askNote && textField("question")}
          {textField("button")}
          {textField("sent")}
        </div>
        <JoinPreview page={values} server={server} language={language} />
      </div>
    </div>
  );
}
