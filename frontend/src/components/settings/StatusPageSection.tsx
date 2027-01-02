import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { MapPage, Server } from "../../api";
import type { Language } from "../../api/pageTexts";
import { okDiscord, STATUS_PARTS, STATUS_TEXTS } from "../../api/statusPage";
import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Input from "../beyond/primitives/input";
import type { SectionProps } from "../GeneralSettings";
import LookFields from "./LookFields";
import { OwnTextField, OwnTextsHead } from "./OwnTexts";
import PageLink from "./PageLink";
import StatusPreview from "./StatusPreview";
import "./publicPages.css";

const LISTED = { no: "statusPage.hint.names", yes: "statusPage.namesListed", always: "statusPage.namesAlwaysListed", untilRestart: "statusPage.namesListedUntilRestart" } as const;

type Props = Pick<SectionProps<"status">, "saved" | "values" | "errors" | "onChange"> & {
  server: Server;
  /** The map page, it says what strangers see on the map. */
  map: MapPage;
  /** The bot takes /whitelist for this server. */
  whitelist: boolean;
  /** Why not, for the hint. */
  unused?: "joinUnused" | "joinNoBot" | "joinAsk" | "joinNoAddress";
  /** The report page is public. */
  reportPage: boolean;
  /** Whether Minecraft's own server list shows the names: "always" in a version that cannot hide them, "untilRestart" when they are off but the server may still run with them on. The switch for them says so while it is off. */
  listed: keyof typeof LISTED;
};

/** What the public status page of one server shows, says and looks like. */
export default function StatusPageSection({ server, map, whitelist, unused = "joinUnused", reportPage, listed, saved, values, errors, onChange }: Props) {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState<Language>(i18n.resolvedLanguage === "de" ? "de" : "en");
  const { parts, texts, look, discord } = values;
  const textField = (key: keyof typeof STATUS_TEXTS) => (
    <OwnTextField
      label={t(`joinPage.${key}`)}
      language={language}
      value={texts[language][key]}
      placeholder={key === "heading" ? server.name : undefined}
      limit={STATUS_TEXTS[key]}
      long={key === "intro"}
      onChange={(text) => onChange({ texts: { ...texts, [language]: { ...texts[language], [key]: text } } })}
    />
  );

  const hintOf = (part: (typeof STATUS_PARTS)[number]) => {
    if (part === "join" && !whitelist) return t(`statusPage.${unused}`);
    // Off here, Minecraft's own list may still show the names.
    if (part === "names" && !parts.names) return t(LISTED[listed]);
    return t(part === "report" && !reportPage ? "statusPage.reportUnused" : `statusPage.hint.${part}`);
  };

  return (
    <div className="joinSettings">
      <div className="joinSettings__body statusSettings">
        <div className="settings">
          <Field label={t("statusPage.public")} hint={t("statusPage.publicHint")} layout="inline">
            <Switch checked={values.public} onCheckedChange={(on) => onChange({ public: on })} />
          </Field>
          <PageLink path={`/status/${server.id}`} works={saved.public} hint={saved.public ? undefined : t("statusPage.linkOff")} />
          <h3>{t("statusPage.shows")}</h3>
          {STATUS_PARTS.map((part) => (
            <Field key={part} label={t(`statusPage.part.${part}`)} hint={hintOf(part)} layout="inline">
              <Switch
                checked={parts[part]}
                onCheckedChange={(on) => {
                  // A wrong link would block saving with its field out of sight.
                  const dropLink = part === "join" && !on && !okDiscord(discord);
                  onChange({ parts: { ...parts, [part]: on }, ...(dropLink && { discord: saved.discord }) });
                }}
              />
            </Field>
          ))}
          {parts.join && (
            <Field label={t("statusPage.invite")} hint={t("statusPage.inviteHint")} error={errors.discord} layout="inline">
              <Input type="url" value={discord} maxLength={100} placeholder="https://discord.gg/..." autoCapitalize="off" autoComplete="off" spellCheck={false} onChange={(e) => onChange({ discord: e.target.value })} />
            </Field>
          )}
          <div className="stack pageStack">
            <LookFields serverId={server.id} page="status" value={look} onChange={(next) => onChange({ look: next })} />
            <OwnTextsHead language={language} onLanguage={setLanguage} hint={t("statusPage.textsHint")} />
            {textField("heading")}
            {textField("intro")}
          </div>
        </div>
        <StatusPreview page={values} map={map} server={server} whitelist={whitelist} reportPage={reportPage} language={language} />
      </div>
    </div>
  );
}
