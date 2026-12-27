import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../../actions";
import { api, type DiscordBot } from "../../api";
import { inviteUrl } from "../../api/discord";
import { useRunning } from "../../store";
import { askSure } from "../../sure";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { trash } from "../beyond/icons/plain";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import BotPermissions from "./BotPermissions";
import TokenForm, { TOKEN } from "./TokenForm";

/** The bot once it has a token: how it is, its token and its invite. */
export default function BotDetails({ bot: { tokenSetAt, state, name, applicationId } }: { bot: DiscordBot }) {
  const { t, i18n } = useTranslation();
  const [replacing, setReplacing] = useState(false);
  // Also what was started on another page.
  const running = useRunning()(TOKEN);
  const removing = running?.act === "remove";
  const replace = useRef<HTMLButtonElement>(null);
  const when = new Date(tokenSetAt).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });

  // The form that had the focus is gone.
  const wasReplacing = useRef(false);
  useLayoutEffect(() => {
    if (wasReplacing.current && !replacing) replace.current?.focus();
    wasReplacing.current = replacing;
  }, [replacing]);

  const remove = async () => {
    const question = { title: t("discord.removeTitle"), description: t("discord.removeHint"), confirmLabel: t("discord.remove"), destructive: true };
    if (!(await askSure(question))) return;
    await run(TOKEN, "remove", () => api.removeDiscordToken(), { done: t("discord.removed"), failed: t("discord.removeFailed"), question });
  };

  return (
    <div className="settings">
      {name && (
        <dl className="settings__row settings__fact">
          <dt>{t("discord.name")}</dt>
          <dd className="selectable">{name}</dd>
        </dl>
      )}
      <dl className="settings__row settings__fact">
        <dt>{t("discord.stateLabel")}</dt>
        <dd className={state === "refused" ? "bad" : undefined}>
          <span role="status">{t(`discord.state.${state}`)}</span>
        </dd>
      </dl>
      {state === "refused" && <Alert tone="danger">{t("discord.refusedHint")}</Alert>}
      {state === "offline" && <Alert tone="warning">{t("discord.offlineHint")}</Alert>}
      {replacing ? (
        <div className="settings__block">
          <TokenForm onDone={() => setReplacing(false)} />
        </div>
      ) : (
        <div className="settings__row settings__remove">
          <div>
            <div className="settings__name">{t("setup.token")}</div>
            <p className="meta">{t("discord.tokenSet", { when })}</p>
          </div>
          <div className="tokenForm__actions">
            <Button ref={replace} tone="secondary" disabled={running !== undefined} onClick={() => setReplacing(true)}>
              {t("discord.replace")}
            </Button>
            <Button tone="secondary" icon={<DrawnIcon icon={trash} />} disabled={running !== undefined && !removing} status={removing ? "loading" : "idle"} onClick={() => void remove()}>
              {t("discord.remove")}
            </Button>
          </div>
        </div>
      )}
      {applicationId && (
        <div className="settings__row settings__remove botInvite">
          <div className="settings__name">{t("discord.invite")}</div>
          <Button tone="secondary" href={inviteUrl(applicationId)} external newTabLabel={t("statusPage.newTab")}>
            {t("discord.openInvite")}
          </Button>
          <BotPermissions />
        </div>
      )}
    </div>
  );
}
