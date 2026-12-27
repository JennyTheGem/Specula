import { useTranslation } from "react-i18next";
import { Outlet, useLocation } from "react-router";

import { ACCOUNT_PAGES, accountPageAt } from "../accountPages";
import { useCan } from "../store";
import { useTitle } from "../useTitle";
import SettingsTabs from "./settings/SettingsTabs";

/** Your account, accounts and activity: the title and the tabs stay, the open page comes below them. */
export default function AccountArea() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const manage = useCan()("manage");
  const current = accountPageAt(pathname) ?? ACCOUNT_PAGES[0];
  useTitle(t(current.label));

  return (
    <div>
      <header className="pageHead">
        <h1 tabIndex={-1}>{t("nav.account")}</h1>
      </header>
      {manage && <SettingsTabs label={t("nav.account")} current={current.path} tabs={ACCOUNT_PAGES.map(({ path, label }) => ({ to: path, label: t(label) }))} />}
      <section aria-label={t(current.label)}>
        <Outlet />
      </section>
    </div>
  );
}
