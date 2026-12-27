import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, type Server } from "../../api";
import { JOIN_TEXTS, type JoinText, type Language } from "../../api/joinPage";
import { MEDIA_ACCEPT, MEDIA_MB, type PageLook } from "../../api/pageLook";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { image, imageAdd, trash, video } from "../beyond/icons/plain";
import Button, { Switch } from "../beyond/primitives/button";
import { SWITCHER_LOOK } from "../beyond/primitives/button/groupContext";
import Field from "../beyond/primitives/field";
import FileDropZone from "../beyond/primitives/fileDropZone";
import Input from "../beyond/primitives/input";
import RadioGroup from "../beyond/primitives/radioGroup";
import Textarea from "../beyond/primitives/textarea";
import TruncateMiddle from "../beyond/text/truncateMiddle";
import type { SectionProps } from "../GeneralSettings";
import JoinPreview from "./JoinPreview";
import "../../joinSettings.css";

const LANGUAGES: { value: Language; name: string }[] = [
  { value: "en", name: "English" },
  { value: "de", name: "Deutsch" },
];
const LONG: JoinText[] = ["intro", "sent"];

function FormPicture({ form }: { form: PageLook["form"] }) {
  return (
    <svg className="formPicture" viewBox="0 0 96 60" aria-hidden="true">
      <g transform={form === "center" ? "translate(32)" : undefined}>
        <rect className="formPicture__panel" width="32" height="60" />
        <rect x="6" y="14" width="14" height="4" />
        <rect x="6" y="24" width="20" height="6" />
        <rect x="6" y="34" width="20" height="6" />
        <rect className="formPicture__button" x="6" y="45" width="20" height="6" />
      </g>
    </svg>
  );
}

type Props = Pick<SectionProps<"join">, "values" | "onChange"> & { server: Pick<Server, "id" | "name" | "accent"> };

/** How the whitelist page of one server looks and what it says. */
export default function JoinPageSection({ values, onChange, server }: Props) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<Language>(i18n.resolvedLanguage === "de" ? "de" : "en");
  const [failed, setFailed] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const zone = useRef<HTMLLabelElement>(null);
  const { look, askNote, texts } = values;
  const { background } = look;

  // An upload takes a while: it goes into the page as it is by then, or nowhere once this one is closed.
  const latest = useRef<Pick<Props, "values" | "onChange"> | null>(null);
  useLayoutEffect(() => {
    latest.current = { values, onChange };
  });
  useEffect(() => () => void (latest.current = null), []);

  const setLook = (patch: Partial<PageLook>) => latest.current?.onChange({ look: { ...latest.current.values.look, ...patch } });
  const upload = async ([file]: File[]) => {
    if (!file) return;
    setFailed(false);
    try {
      setLook({ background: await api.uploadBackground(server.id, "join", file) });
    } catch (error) {
      setFailed(true);
      throw error;
    }
  };
  const remove = () => {
    zone.current?.querySelector("button")?.focus();
    setFailed(false);
    setLook({ background: null });
  };

  // Specula's own text in that language, with the placeholders as they are typed.
  const lng = { lng: language };
  const builtIn: Record<JoinText, string> = {
    heading: t("join.title", { ...lng, server: "{server}" }),
    intro: t("join.hint", { ...lng, discord: "{name}" }),
    question: t("join.note", lng),
    button: t("join.send", lng),
    sent: t("join.sentHint", { ...lng, server: "{server}" }),
  };
  const textField = (key: JoinText) => {
    const Control = LONG.includes(key) ? Textarea : Input;
    return (
      <Field key={key} label={t(`joinPage.${key}`)}>
        <Control
          lang={language}
          value={texts[language][key]}
          placeholder={builtIn[key]}
          maxLength={JOIN_TEXTS[key]}
          remainingLabel={(count: number) => t("join.remaining", { count })}
          {...(LONG.includes(key) ? { minRows: 2 } : { counter: true })}
          onChange={(event) => onChange({ texts: { ...texts, [language]: { ...texts[language], [key]: event.target.value } } })}
        />
      </Field>
    );
  };

  return (
    <section className="settings joinSettings" aria-labelledby="settings-join">
      <h2 id="settings-join">{t("joinPage.title")}</h2>
      <p>{t("joinPage.hint")}</p>
      <div className="joinSettings__body">
        <div className="stack">
          <Field
            label={t("joinPage.background")}
            hint={t("joinPage.backgroundHint", { size: MEDIA_MB })}
            error={failed ? t("joinPage.uploadFailed") : background && broken === background.url ? t("joinPage.broken") : undefined}
          >
            <FileDropZone
              ref={zone}
              accept={MEDIA_ACCEPT}
              maxSize={MEDIA_MB * 1_000_000}
              value={[]}
              icon={<DrawnIcon icon={imageAdd} />}
              dropLabel={t("joinPage.drop")}
              buttonLabel={t("joinPage.choose")}
              noneLabel=""
              successLabel={t("joinPage.uploaded")}
              errorLabel=""
              chosenLabel={() => ""}
              rejectedLabel={(rejected) => {
                const [{ file, reason }] = rejected;
                return reason === "count" ? t("joinPage.oneFile") : t(reason === "size" ? "joinPage.tooBig" : "joinPage.wrongType", { name: file.name, size: MEDIA_MB });
              }}
              onFiles={upload}
              onReject={() => setFailed(false)}
            />
          </Field>
          {background && (
            <div className="joinSettings__file">
              <DrawnIcon icon={background.kind === "video" ? video : image} />
              <TruncateMiddle text={background.name} />
              <Button tone="ghost" shape="square" label={t("joinPage.removeFile", { name: background.name })} icon={<DrawnIcon icon={trash} />} onClick={remove} />
            </div>
          )}

          <Field label={t("joinPage.form")}>
            <RadioGroup
              orientation="horizontal"
              value={look.form}
              onValueChange={(form) => setLook({ form: form as PageLook["form"] })}
              options={(["side", "center"] as const).map((form) => ({
                value: form,
                label: (
                  <span className="joinSettings__choice">
                    <FormPicture form={form} />
                    {t(`joinPage.${form}`)}
                  </span>
                ),
              }))}
            />
          </Field>

          <div className="joinSettings__texts">
            <h3>{t("joinPage.texts")}</h3>
            <Button.Group type="switcher" label={t("joinPage.language")} value={language} onValueChange={(next) => setLanguage(next as Language)} {...SWITCHER_LOOK}>
              {LANGUAGES.map(({ value: code, name }) => (
                <Button key={code} value={code} lang={code}>
                  {name}
                </Button>
              ))}
            </Button.Group>
            <p className="meta">{t("joinPage.textsHint")}</p>
          </div>
          {textField("heading")}
          {textField("intro")}
          <Field label={t("joinPage.askNote")} hint={t("joinPage.askNoteHint")} layout="inline">
            <Switch checked={askNote} onCheckedChange={(on) => onChange({ askNote: on })} />
          </Field>
          {askNote && textField("question")}
          {textField("button")}
          {textField("sent")}
        </div>
        <JoinPreview page={values} server={server} language={language} onBroken={setBroken} />
      </div>
    </section>
  );
}
