import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccessText } from "../accessText";
import { attemptInRow, holdFocus } from "../actions";
import { api, type Account } from "../api";
import AccountDialog from "../components/AccountDialog";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { crown, edit, trash } from "../components/beyond/icons/plain";
import Alert from "../components/beyond/primitives/alert";
import Avatar from "../components/beyond/primitives/avatar";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import ContextMenu from "../components/beyond/primitives/contextMenu";
import { confirm } from "../components/beyond/primitives/dialog";
import ListRow from "../components/beyond/primitives/listRow";
import Skeleton from "../components/beyond/primitives/skeleton";
import { useAccount, useStore } from "../store";
import { askSure } from "../sure";
import { useTitle } from "../useTitle";

/** handing: who is becoming the owner right now. */
type RowProps = { account: Account; access: string; handing: string | null; onEdit: () => void; onRemove: (from: Element) => void; onHandOver: (from: Element) => void };

function AccountRow({ account: { id, name, admin, owner }, access, handing, onEdit, onRemove, onHandOver }: RowProps) {
  const { t } = useTranslation();
  const me = useAccount();
  const own = me?.id === id;
  const canTake = Boolean(me?.owner && admin);
  const waits = handing !== null && handing !== id;
  const row = { title: name, description: access, leading: <Avatar name={name} shape="rounded" decorative /> };
  // Nobody can change or remove their own account here, or the owner's.
  if (own) return <ListRow {...row} meta={<Badge variant="outline">{t("accounts.you")}</Badge>} />;
  if (owner) return <ListRow {...row} />;
  return (
    <ContextMenu
      label={name}
      items={(from) => [
        { id: "edit", label: t("accounts.edit"), icon: <DrawnIcon icon={edit} />, onSelect: onEdit },
        ...(canTake ? [{ id: "handOver", label: t("accounts.handOver"), icon: <DrawnIcon icon={crown} dashed={handing !== null} />, disabled: handing !== null, onSelect: () => onHandOver(from) }] : []),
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
            {canTake && <Button shape="square" size="sm" tone="ghost" status={handing === id ? "loading" : "idle"} disabled={waits} focusableWhenDisabled icon={<DrawnIcon icon={crown} dashed={waits} />} label={t("accounts.makeOwner", { name })} onClick={(event) => onHandOver(event.currentTarget)} />}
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
  const ownerChanged = useStore((s) => s.ownerChanged);
  const accessText = useAccessText();
  const newest = useRef(0);
  const [handing, setHanding] = useState<string | null>(null);
  /** Brings focus back that goes with its row. */
  const redrawn = useRef<() => void>(null);
  useTitle(t("accounts.title"));

  const load = useCallback(() => {
    const turn = ++newest.current;
    return api.accounts().then(
      (all) => {
        if (turn !== newest.current) return;
        const focused = document.activeElement;
        redrawn.current = focused && focused !== document.body ? holdFocus(focused) : null;
        setAccounts(all.toSorted((a, b) => Number(b.owner ?? false) - Number(a.owner ?? false)));
        setFailed(false);
        // Nobody can save it for the owner.
        setDialog((now) => (all.some((a) => a.owner && a.id === now.account?.id) ? { ...now, open: false } : now));
      },
      () => {
        if (turn === newest.current) setFailed(true);
      },
    );
  }, []);
  useEffect(() => void load(), [load, ownerChanged]);
  useLayoutEffect(() => {
    redrawn.current?.();
    redrawn.current = null;
  }, [accounts]);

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

  const handOver = async (from: Element, { id, name }: Account) => {
    const question = { title: t("accounts.makeOwnerTitle", { name }), description: t("accounts.makeOwnerHint", { name }), confirmLabel: t("accounts.handOverConfirm") };
    if (!(await askSure(question))) return;
    setHanding(id);
    await attemptInRow(from, () => api.handOver(id).finally(load), { done: t("accounts.handedOver", { name }), failed: t("accounts.handOverFailed", { name }), question });
    setHanding(null);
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
          <ListRow.Group className="serverList">
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} access={accessText(account)} handing={handing} onEdit={() => setDialog({ open: true, account })} onRemove={(from) => void remove(from, account)} onHandOver={(from) => void handOver(from, account)} />
            ))}
          </ListRow.Group>
          <AccountDialog {...dialog} accounts={accounts} onChanged={load} onClose={() => setDialog((now) => ({ ...now, open: false }))} />
        </>
      )}
    </div>
  );
}
