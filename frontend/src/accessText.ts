import { useTranslation } from "react-i18next";

import { roleOn } from "./access";
import type { Account, Role } from "./api";
import { useStore } from "./store";

/** What someone may do, in words. */
export function useAccessText() {
  const { t, i18n } = useTranslation();
  const servers = useStore((s) => s.servers);
  return ({ admin, owner, coOwner, servers: roles }: Account) => {
    if (owner) return t("accounts.owner");
    if (coOwner) return t("accounts.coOwner");
    if (admin) return t("accounts.admin");
    const on = (role: Role) => new Intl.ListFormat(i18n.resolvedLanguage).format(servers.filter((s) => roleOn(roles, s.id) === role).map((s) => s.name));
    const text = (["admin", "moderator", "helper"] as const).flatMap((role) => (on(role) ? [t(`accounts.on.${role}`, { servers: on(role) })] : [])).join(", ");
    return text ? text[0].toUpperCase() + text.slice(1) : t("accounts.none");
  };
}
