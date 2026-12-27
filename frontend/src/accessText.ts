import { useTranslation } from "react-i18next";

import { roleOn } from "./access";
import type { Account, Role } from "./api";
import { useStore } from "./store";

/** What someone may do, in words. */
export function useAccessText() {
  const { t, i18n } = useTranslation();
  const servers = useStore((s) => s.servers);
  return ({ admin, owner, servers: roles }: Account) => {
    if (owner) return t("accounts.owner");
    if (admin) return t("accounts.admin");
    const on = (role: Role) => new Intl.ListFormat(i18n.resolvedLanguage).format(servers.filter((s) => roleOn(roles, s.id) === role).map((s) => s.name));
    const moderator = on("moderator");
    const helper = on("helper");
    if (moderator && helper) return t("accounts.both", { moderator, helper });
    if (moderator) return t("accounts.moderatorOn", { servers: moderator });
    return helper ? t("accounts.helperOn", { servers: helper }) : t("accounts.none");
  };
}
