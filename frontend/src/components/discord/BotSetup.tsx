import { useTranslation } from "react-i18next";

import Button from "../beyond/primitives/button";
import TokenForm from "./TokenForm";

const PORTAL = "https://discord.com/developers/applications";

/** Before there is a token: what the bot does and the way to one. */
export default function BotSetup() {
  const { t } = useTranslation();
  return (
    <section className="settings" aria-labelledby="discord-setup">
      <h2 id="discord-setup">{t("discord.setUp")}</h2>
      <div className="stack botSetup">
        <p>{t("setup.discordHint")}</p>
        <ol className="plainList botSteps">
          <li>
            {t("discord.stepApp")}{" "}
            <Button tone="link" className="roomyLink" href={PORTAL} external newTabLabel={t("statusPage.newTab")}>
              Discord Developer Portal
            </Button>
          </li>
          <li>{t("discord.stepReset")}</li>
          <li>{t("discord.stepPaste")}</li>
        </ol>
        <TokenForm />
      </div>
    </section>
  );
}
