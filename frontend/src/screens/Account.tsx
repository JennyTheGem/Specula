import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccessText } from "../accessText";
import ChangePassword from "../components/account/ChangePassword";
import Sessions from "../components/account/Sessions";
import Button from "../components/beyond/primitives/button";
import { useAccount, useStore } from "../store";

/** The person's own account. What only applies to this browser is on the settings page. */
export default function Account() {
  const { t } = useTranslation();
  const account = useAccount();
  const loaded = useStore((s) => s.loaded);
  const accessText = useAccessText();
  const [changing, setChanging] = useState(false);

  if (!account) return null;
  return (
    <div>
      <div className="settings">
        <dl className="settings__row settings__fact">
          <dt>{t("login.name")}</dt>
          <dd className="selectable">{account.name}</dd>
        </dl>
        <dl className="settings__row settings__fact">
          <dt>{t("account.role")}</dt>
          {/* The names of the servers come a moment later. */}
          <dd>{(account.admin || loaded) && accessText(account)}</dd>
        </dl>
        <div className="settings__row settings__remove">
          <div>
            <div className="settings__name">{t("account.password")}</div>
            <p className="meta">{t("account.passwordHint")}</p>
          </div>
          <Button tone="secondary" onClick={() => setChanging(true)}>
            {t("account.change")}
          </Button>
        </div>
      </div>
      <Sessions />
      <ChangePassword open={changing} onClose={() => setChanging(false)} />
    </div>
  );
}
