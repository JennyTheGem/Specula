import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccessText } from "../accessText";
import ChangePassword from "../components/account/ChangePassword";
import Sessions from "../components/account/Sessions";
import Button from "../components/beyond/primitives/button";
import { useAccount, useStore } from "../store";
import { useTitle } from "../useTitle";

/** The person's own account. What only applies to this browser is on the settings page. */
export default function Account() {
  const { t } = useTranslation();
  const account = useAccount();
  const loaded = useStore((s) => s.loaded);
  const accessText = useAccessText();
  const [changing, setChanging] = useState(false);
  useTitle(t("account.title"));

  if (!account) return null;
  return (
    <div>
      <header className="pageHead">
        <h1 tabIndex={-1}>{t("account.title")}</h1>
      </header>
      <section className="settings" aria-label={t("account.title")}>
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
      </section>
      <Sessions />
      <ChangePassword open={changing} onClose={() => setChanging(false)} />
    </div>
  );
}
