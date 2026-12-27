import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { roleOn } from "../access";
import { attemptInRow } from "../actions";
import { api, type Account, type Role } from "../api";
import AccountDialog from "../components/AccountDialog";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { edit, trash } from "../components/beyond/icons/plain";
import Alert from "../components/beyond/primitives/alert";
import Avatar from "../components/beyond/primitives/avatar";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import ContextMenu from "../components/beyond/primitives/contextMenu";
import { confirm } from "../components/beyond/primitives/dialog";
import ListRow from "../components/beyond/primitives/listRow";
import Skeleton from "../components/beyond/primitives/skeleton";
import { useAccount, useStore } from "../store";
import { useTitle } from "../useTitle";

/** What someone may do, in words. */
function useAccessText() {
  const { t, i18n } = useTranslation();
  const servers = useStore((s) => s.servers);
  return ({ admin, servers: roles }: Account) => {
    if (admin) return t("accounts.admin");
    const on = (role: Role) => new Intl.ListFormat(i18n.resolvedLanguage).format(servers.filter((s) => roleOn(roles, s.id) === role).map((s) => s.name));
    const moderator = on("moderator");
    const helper = on("helper");
    if (moderator && helper) return t("accounts.both", { moderator, helper });
    if (moderator) return t("accounts.moderatorOn", { servers: moderator });
    return helper ? t("accounts.helperOn", { servers: helper }) : t("accounts.none");
  };
}

type RowProps = { account: Account; access: string; onEdit: () => void; onRemove: (from: Element) => void };

function AccountRow({ account: { id, name }, access, onEdit, onRemove }: RowProps) {
  const { t } = useTranslation();
  const own = useAccount()?.id === id;
  const row = { title: name, description: access, leading: <Avatar name={name} shape="rounded" decorative /> };
  // Only another admin can change or remove your account.
  if (own) return <ListRow {...row} meta={<Badge variant="outline">{t("accounts.you")}</Badge>} />;
  return (
    <ContextMenu
      label={name}
      items={(from) => [
        { id: "edit", label: t("accounts.edit"), icon: <DrawnIcon icon={edit} />, onSelect: onEdit },
        { id: "remove", label: t("accounts.remove"), icon: <DrawnIcon icon={trash} />, tone: "danger", onSelect: () => onRemove(from) },
      ]}
    >
      <ListRow
        {...row}
        showActions="always"
        actionsLabel={name}
        actions={
          <>
            <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={edit} />} label={t("accounts.editName", { name })} onClick={onEdit} />
            <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("servers.removeName", { name })} onClick={(event) => onRemove(event.currentTarget)} />
          </>
        }
      />
    </ContextMenu>
  );
}

export default function Accounts() {
  const { t } = useTranslation();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; account: Account | null }>({ open: false, account: null });
  const loaded = useStore((s) => s.loaded);
  const accessText = useAccessText();
  useTitle(t("accounts.title"));

  const load = useCallback(
    () =>
      api.accounts().then(
        (all) => {
          setAccounts(all);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );
  useEffect(() => void load(), [load]);

  const remove = async (from: Element, { id, name }: Account) => {
    const sure = await confirm({
      title: t("servers.removeTitle", { name }),
      description: t("accounts.removeHint"),
      confirmLabel: t("accounts.remove"),
      cancelLabel: t("power.cancel"),
      destructive: true,
    });
    if (sure) await attemptInRow(from, () => api.removeAccount(id).finally(load), { done: t("accounts.removed", { name }) });
  };

  const ready = loaded && accounts;
  return (
    <div>
      <header className="pageHead">
        <div>
          <h1 tabIndex={-1}>{t("accounts.title")}</h1>
          {accounts && <p>{t("accounts.count", { count: accounts.length })}</p>}
        </div>
        <Button tone="secondary" disabled={!ready} onClick={() => setDialog({ open: true, account: null })}>
          {t("accounts.add")}
        </Button>
      </header>
      {failed && <Alert className="loadingPage" tone="danger">{t("login.failed")}</Alert>}
      {!ready && !failed && <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("accounts.loading")} />}
      {ready && (
        <>
          <ListRow.Group className="serverList accountList">
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} access={accessText(account)} onEdit={() => setDialog({ open: true, account })} onRemove={(from) => void remove(from, account)} />
            ))}
          </ListRow.Group>
          <AccountDialog {...dialog} accounts={accounts} onChanged={load} onClose={() => setDialog((now) => ({ ...now, open: false }))} />
        </>
      )}
    </div>
  );
}
