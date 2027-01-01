import { useTranslation } from "react-i18next";

import { PortalLink, PrivateSteps } from "./Portal";
import TokenForm from "./TokenForm";

/** Before there is a token: what the bot does and the way to one. */
export default function BotSetup() {
  const { t } = useTranslation();
  return (
    <section className="settings" aria-labelledby="discord-setup">
      <h3 id="discord-setup">{t("discord.setUp")}</h3>
      <div className="stack botSetup">
        <p>{t("setup.discordHint")}</p>
        <ol className="plainList botSteps">
          <li>
            {t("discord.stepApp")} <PortalLink />
          </li>
          <PrivateSteps why />
          <li>{t("discord.stepReset")}</li>
          <li>{t("discord.stepPaste")}</li>
        </ol>
        <TokenForm />
      </div>
    </section>
  );
}
