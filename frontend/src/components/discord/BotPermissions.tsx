import { useTranslation } from "react-i18next";

/** What the invite asks for, as in inviteUrl. */
export default function BotPermissions() {
  const { t } = useTranslation();
  return (
    <div>
      <p>{t("setup.permissions")}</p>
      <ul className="plainList">
        <li>{t("setup.viewChannels")}</li>
        <li>{t("setup.manageChannels")}</li>
        <li>{t("setup.sendMessages")}</li>
        <li>{t("setup.connect")}</li>
        <li>{t("setup.slashCommands")}</li>
      </ul>
    </div>
  );
}
