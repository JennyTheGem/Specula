import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";

import { useAccessText } from "../accessText";
import ChangePassword from "../components/account/ChangePassword";
import MinecraftName from "../components/account/MinecraftName";
import Sessions from "../components/account/Sessions";
import Button from "../components/beyond/primitives/button";
import Spinner from "../components/beyond/primitives/spinner";
import Failed from "../components/Failed";
import { toTitle, useOwnerQuestion } from "../ownerQuestion";
import { accountNow, askWho, giveUpOwner, reconnect, useAccount, useCan, useStore } from "../store";

/** The person's own account. What only applies to this browser is on the settings page. */
export default function Account() {
  const { t } = useTranslation();
  const account = useAccount();
  const { loaded, lost, connecting } = useStore(useShallow((s) => ({ loaded: s.loaded, lost: s.lost, connecting: s.connecting })));
  const accessText = useAccessText();
  const can = useCan();
  const [changing, setChanging] = useState(false);
  const isOwner = account?.coOwner === true;
  const askOwner = useOwnerQuestion(isOwner);

  const giveUp = async (id: string) => {
    const gone = await askOwner({
      title: t("account.giveUpTitle"),
      description: t("account.giveUpHint"),
      confirmLabel: t("account.giveUpConfirm"),
      done: t("account.gaveUp"),
      // Gone already, from another tab: the page shows it.
      failed: () => (accountNow()?.coOwner ? t("account.giveUpFailed") : ""),
      send: async (password) => {
        try {
          return await giveUpOwner(id, password);
        } catch (error) {
          await askWho().catch(() => {});
          throw error;
        }
      },
    });
    if (gone) toTitle();
  };

  if (!account) return null;
  // The names of the servers come a moment later.
  const known = account.admin || loaded;
  return (
    <div>
      <div className="settings">
        <dl className="settings__row settings__fact">
          <dt>{t("login.name")}</dt>
          <dd className="selectable">{account.name}</dd>
        </dl>
        <dl className="settings__row settings__fact">
          <dt>{t("account.role")}</dt>
          <dd>{known ? accessText(account) : !lost && <Spinner size="sm" delay={150} label={t("servers.loading")} />}</dd>
        </dl>
        {!known && lost && <Failed again={reconnect} trying={connecting} />}
        {can("manage") && <MinecraftName />}
        <div className="settings__row settings__remove">
          <div>
            <div className="settings__name">{t("account.password")}</div>
            <p className="meta">{t("account.passwordHint")}</p>
          </div>
          <Button tone="secondary" onClick={() => setChanging(true)}>
            {t("account.change")}
          </Button>
        </div>
        {isOwner && (
          <div className="settings__row settings__remove">
            <div>
              <div className="settings__name">{t("account.ownerRole")}</div>
              <p className="meta">{t("account.ownerRoleHint")}</p>
            </div>
            <Button tone="secondary" onClick={() => void giveUp(account.id)}>
              {t("account.giveUp")}
            </Button>
          </div>
        )}
      </div>
      <Sessions />
      <ChangePassword open={changing} onClose={() => setChanging(false)} />
    </div>
  );
}
