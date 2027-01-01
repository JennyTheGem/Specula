import { useTranslation } from "react-i18next";

import Button from "../beyond/primitives/button";

const PORTAL = "https://discord.com/developers/applications";

export function PortalLink() {
  const { t } = useTranslation();
  return (
    <Button tone="link" className="roomyLink portalLink" href={PORTAL} external newTabLabel={t("statusPage.newTab")}>
      Discord Developer Portal
    </Button>
  );
}

/** What makes the bot private there, as items of a list. In this order: Discord keeps a bot public while it has an install link. */
export function PrivateSteps({ why }: { /** Says at the step why it is needed. */ why?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <li>{t("discord.stepInstallLink")}</li>
      <li>
        {t("discord.stepPublicBot")} {why && t("discord.stepPublicWhy")}
      </li>
    </>
  );
}
