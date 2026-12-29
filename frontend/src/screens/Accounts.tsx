import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccessText } from "../accessText";
import { holdFocus, run } from "../actions";
import { api, NotOwnPasswordError, type Account } from "../api";
import AccountDialog from "../components/AccountDialog";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { crown, edit, trash } from "../components/beyond/icons/plain";
import Avatar from "../components/beyond/primitives/avatar";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import ContextMenu from "../components/beyond/primitives/contextMenu";
import { confirm } from "../components/beyond/primitives/dialog";
import ListRow from "../components/beyond/primitives/listRow";
import { toast } from "../components/beyond/primitives/toast";
import Failed from "../components/Failed";
import Loading, { LoadingRows } from "../components/Loading";
import { accountId, reconnect, useAccount, useRunning, useStore } from "../store";
import { askPassword, askSure } from "../sure";

const keyOf = (id: string) => `accounts/${id}`;

type RowProps = { account: Account; access: string; onEdit: () => void; onRemove: (from: Element) => void; onHandOver: () => void };

function AccountRow({ account: { id, name, admin, owner, ownPassword }, access, onEdit, onRemove, onHandOver }: RowProps) {
  const { t } = useTranslation();
  const me = useAccount();
  const own = me?.id === id;
  const removing = useRunning()(keyOf(id)) !== undefined;
  const canTake = Boolean(me?.owner && admin);
  // Whoever set it could sign in as the owner. The entry stays, or the owner would look for it.
  const blocked = canTake && !ownPassword;
  const whyId = useId();
  const why = blocked && t("accounts.notOwnPassword", { name });
  const row = { title: name, description: why ? <>{access}<span id={whyId} className="serverList__why">{why}</span></> : access, leading: <Avatar name={name} shape="rounded" decorative /> };
  // Nobody can change or remove their own account here, or the owner's.
  if (own) return <ListRow {...row} meta={<Badge variant="outline">{t("accounts.you")}</Badge>} />;
  if (owner) return <ListRow {...row} />;
  return (
    <ContextMenu
      label={name}
      items={(from) => [
        { id: "edit", label: t("accounts.edit"), icon: <DrawnIcon icon={edit} />, onSelect: onEdit },
        ...(canTake ? [{ id: "handOver", label: t("accounts.handOver"), content: why ? <>{t("accounts.handOver")}<span className="serverList__why">{why}</span></> : undefined, icon: <DrawnIcon icon={crown} dashed={blocked} />, disabled: blocked, onSelect: onHandOver }] : []),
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
            {canTake && <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={crown} dashed={blocked} />} label={t("accounts.makeOwner", { name })} disabled={blocked} focusableWhenDisabled aria-describedby={blocked ? whyId : undefined} onClick={onHandOver} />}
            <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("servers.removeName", { name })} status={removing ? "loading" : "idle"} onClick={(event) => onRemove(event.currentTarget)} />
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
  const [trying, setTrying] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; account: Account | null }>({ open: false, account: null });
  const loaded = useStore((s) => s.loaded);
  // The names of the servers do not come.
  const lost = useStore((s) => s.lost && !s.loaded);
  const connecting = useStore((s) => s.connecting);
  const ownerChanged = useStore((s) => s.ownerChanged);
  const accountsChanged = useStore((s) => s.accountsChanged);
  const accessText = useAccessText();
  const newest = useRef(0);
  /** Brings focus back that goes with its row. */
  const redrawn = useRef<() => void>(null);

  const load = useCallback(() => {
    const turn = ++newest.current;
    return api.accounts().then(
      (all) => {
        if (turn !== newest.current) return all;
        const focused = document.activeElement;
        redrawn.current = focused && focused !== document.body ? holdFocus(focused) : null;
        setAccounts(all.toSorted((a, b) => Number(b.owner ?? false) - Number(a.owner ?? false)));
        setFailed(false);
        setDialog((now) => {
          const account = all.find((a) => a.id === now.account?.id);
          // Nobody can save it for the owner.
          return account ? { open: now.open && !account.owner, account } : now;
        });
        return all;
      },
      () => {
        if (turn === newest.current) setFailed(true);
        return null;
      },
    );
  }, []);
  useEffect(() => void load(), [load, ownerChanged, accountsChanged]);
  useLayoutEffect(() => {
    redrawn.current?.();
    redrawn.current = null;
  }, [accounts]);

  const remove = async (from: Element, { id, name, admin }: Account) => {
    const question = {
      title: t("servers.removeTitle", { name }),
      description: t("accounts.removeHint"),
      confirmLabel: t("accounts.remove"),
      destructive: true,
    };
    const sure = await (admin ? askSure(question) : confirm({ ...question, cancelLabel: t("power.cancel") }));
    if (sure) await run(keyOf(id), "remove", () => api.removeAccount(id).finally(load), { done: t("accounts.removed", { name }), failed: t("accounts.removeFailed", { name }), question }, from);
  };

  const handOver = async ({ id, name }: Account) => {
    const given = await askPassword({
      title: t("accounts.makeOwnerTitle", { name }),
      description: t("accounts.makeOwnerHint", { name }),
      confirmLabel: t("accounts.handOverConfirm"),
      failed: (error) => t(error instanceof NotOwnPasswordError ? "accounts.notOwnPassword" : "accounts.handOverFailed", { name }),
      // Says so in here: the question may be gone by then, after the back button.
      send: async (password) => {
        const from = accountId();
        const left = await api.handOver(id, password).finally(() => void load());
        if (left !== null && accountId() === from) toast.success(t("accounts.handedOver", { name }));
        return left;
      },
    });
    // The button is gone by then.
    if (given) requestAnimationFrame(() => document.querySelector<HTMLElement>("h1")?.focus());
  };

  const again = () => {
    if (lost) reconnect();
    if (!failed) return;
    setTrying(true);
    void load().finally(() => setTrying(false));
  };

  const ready = loaded && accounts;
  return (
    <div>
      <div className="tabHead">
        <p>{accounts && t("accounts.count", { count: accounts.length })}</p>
        <Button tone="secondary" disabled={!ready} onClick={() => setDialog({ open: true, account: null })}>
          {t("accounts.add")}
        </Button>
      </div>
      {(failed || lost) && <Failed className="loadingPage" again={again} trying={trying || (lost && connecting)} />}
      {!ready && !failed && !lost && (
        <Loading label={t("accounts.loading")}>
          <LoadingRows className="" group="serverList" />
        </Loading>
      )}
      {ready && (
        <>
          <ListRow.Group className="serverList">
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} access={accessText(account)} onEdit={() => setDialog({ open: true, account })} onRemove={(from) => void remove(from, account)} onHandOver={() => void handOver(account)} />
            ))}
          </ListRow.Group>
          <AccountDialog {...dialog} accounts={accounts} onChanged={load} onClose={() => setDialog((now) => ({ ...now, open: false }))} />
        </>
      )}
    </div>
  );
}
