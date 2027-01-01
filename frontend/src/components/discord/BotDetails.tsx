import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../../actions";
import { api, ApiError, type DiscordBot } from "../../api";
import { inviteUrl } from "../../api/discord";
import { tokenProblem } from "../../problem";
import { useAccount, useRunning } from "../../store";
import { askSure } from "../../sure";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { trash } from "../beyond/icons/plain";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import { backTo } from "./backTo";
import BotPermissions from "./BotPermissions";
import { PortalLink, PrivateSteps } from "./Portal";
import TokenForm, { TOKEN } from "./TokenForm";

/** One that is gone already, such as removed in another tab, counts as removed. */
const removeToken = () =>
  api.removeDiscordToken().catch((error: unknown) => {
    if (!(error instanceof ApiError && error.code === "unknown")) throw error;
  });

/** The saved token, only for the main owner. */
function SavedToken({ when }: { when: string }) {
  const { t } = useTranslation();
  const [replacing, setReplacing] = useState(false);
  // Also what was started on another page.
  const running = useRunning()(TOKEN);
  const removing = running?.act === "remove";
  const replace = useRef<HTMLButtonElement>(null);

  // The form that had the focus is gone.
  const wasReplacing = useRef(false);
  useLayoutEffect(() => {
    if (wasReplacing.current && !replacing) replace.current?.focus();
    wasReplacing.current = replacing;
  }, [replacing]);

  const remove = async () => {
    const question = { title: t("discord.removeTitle"), description: t("discord.removeHint"), confirmLabel: t("discord.remove"), destructive: true, back: backTo(replace.current) };
    if (!(await askSure(question))) return;
    await run(TOKEN, "remove", removeToken, { done: t("discord.removed"), failed: (error) => tokenProblem(error, t("discord.removeFailed")), question });
  };

  if (replacing)
    return (
      <div className="settings__block">
        <TokenForm onDone={() => setReplacing(false)} />
      </div>
    );
  return (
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
  );
}

/** The bot once it has a token: how it is, its token and its invite. */
export default function BotDetails({ bot: { tokenSetAt, state, name, applicationId, isPublic } }: { bot: DiscordBot }) {
  const { t, i18n } = useTranslation();
  const mainOwner = useAccount()?.owner === true;
  const when = new Date(tokenSetAt).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });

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
      {state === "refused" && <Alert tone="danger">{t(mainOwner ? "discord.refusedHint" : "discord.refusedAsk")}</Alert>}
      {state === "offline" && <Alert tone="warning">{t("discord.offlineHint")}</Alert>}
      {/* With open, a focus on its link moves on when it goes. */}
      <Alert tone="warning" open={isPublic === true} title={t("discord.publicTitle")}>
        {t("discord.publicHint")} <PortalLink />
        <ol className="plainList">
          <PrivateSteps />
        </ol>
        <p>{t("discord.publicEnds")}</p>
      </Alert>
      {mainOwner ? (
        <SavedToken when={when} />
      ) : (
        <div className="settings__row settings__remove">
          <div>
            <div className="settings__name">{t("setup.token")}</div>
            <p className="meta">{t("discord.tokenSet", { when })}</p>
            <p>{t("discord.tokenFixed")}</p>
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
