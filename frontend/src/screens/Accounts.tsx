import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { mayChange } from "../access";
import { useAccessText } from "../accessText";
import { holdFocus, run } from "../actions";
import { api, ConfirmError, NotOwnPasswordError, type Account, type Server } from "../api";
import AccountDialog from "../components/AccountDialog";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { crown, edit, trash, userSwitch } from "../components/beyond/icons/plain";
import Avatar from "../components/beyond/primitives/avatar";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import ContextMenu from "../components/beyond/primitives/contextMenu";
import DropdownMenu, { type MenuEntry, type MenuItem } from "../components/beyond/primitives/dropdownMenu";
import ListRow from "../components/beyond/primitives/listRow";
import { toast } from "../components/beyond/primitives/toast";
import DeopBox from "../components/DeopBox";
import Failed from "../components/Failed";
import Loading, { LoadingRows } from "../components/Loading";
import { operatorOn, sayStillOperator, takeOperator } from "../operators";
import { notMine, toTitle, useOwnerQuestion } from "../ownerQuestion";
import { accountId, accountNow, passwordNeeded, reconnect, useAccount, useRunning, useStore } from "../store";
import { askPassword, useSure } from "../sure";

const keyOf = (id: string) => `accounts/${id}`;
const sayGone = (text: string) => toast.info(text, { key: "accounts/gone" });
const crownOf = (id: string) => `crown-${id}`;
/** The main owner first, then the other owners. */
const rank = ({ owner, coOwner }: Account) => (owner ? 0 : coOwner ? 1 : 2);

/** What the main owner does with the role. The names of their texts. */
type OwnerAct = "giveOwner" | "takeOwner" | "handOver";

type RowProps = { account: Account; access: string; onEdit: () => void; onRemove: (from: Element) => void; onOwner: (act: OwnerAct) => void };

function AccountRow({ account, access, onEdit, onRemove, onOwner }: RowProps) {
  const { t } = useTranslation();
  const me = useAccount();
  const { id, name, admin, coOwner, ownPassword } = account;
  const own = me?.id === id;
  const removing = useRunning()(keyOf(id)) !== undefined;
  const crowned = Boolean(me?.owner && admin);
  // Whoever set it could sign in with the new role. The entries stay, or the main owner would look for them.
  const blocked = crowned && !ownPassword;
  const whyId = useId();
  const why = blocked && t("accounts.notOwnPassword", { name });
  const row = { title: name, description: why ? <>{access}<span id={whyId} className="serverList__why">{why}</span></> : access, leading: <Avatar name={name} shape="rounded" decorative /> };
  const entry = (act: OwnerAct, icon: typeof crown, disabled: boolean): MenuItem => ({
    label: t(`accounts.${act}`),
    content: disabled ? <>{t(`accounts.${act}`)}<span className="serverList__why">{why}</span></> : undefined,
    icon: <DrawnIcon icon={icon} dashed={disabled} />,
    disabled,
    onSelect: () => onOwner(act),
    // Giving and taking are one place, so it keeps the focus when someone else was faster.
    id: act === "handOver" ? act : "role",
  });
  const roleEntry = () => entry(coOwner ? "takeOwner" : "giveOwner", crown, blocked && !coOwner);
  // Last and behind a line, so nobody takes it for the other one.
  const handOver = (): MenuEntry[] => [{ type: "divider", id: "last" }, { ...entry("handOver", userSwitch, blocked), tone: "danger" }];
  if (own) return <ListRow {...row} meta={<Badge variant="outline">{t("accounts.you")}</Badge>} />;
  if (!me || !mayChange(me, account)) return <ListRow {...row} />;
  return (
    <ContextMenu
      label={name}
      items={(from) => [
        { id: "edit", label: t("accounts.edit"), icon: <DrawnIcon icon={edit} />, onSelect: onEdit },
        ...(crowned ? [roleEntry()] : []),
        { id: "remove", label: t("accounts.remove"), icon: <DrawnIcon icon={trash} />, tone: "danger", onSelect: () => onRemove(from) },
        ...(crowned ? handOver() : []),
      ]}
    >
      <ListRow
        {...row}
        showActions="always"
        actionsLabel={name}
        actions={
          <>
            <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={edit} />} label={t("accounts.editName", { name })} onClick={onEdit} />
            {crowned && (
              <DropdownMenu align="end" items={[{ type: "label", id: "who", label: t("accounts.crown", { name }) }, roleEntry(), ...handOver()]}>
                <Button id={crownOf(id)} shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={crown} />} label={t("accounts.crown", { name })} aria-describedby={blocked ? whyId : undefined} />
              </DropdownMenu>
            )}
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
  // Nothing else tells that someone has another Minecraft name.
  const settingsChanged = useStore((s) => s.settingsChanged);
  const accessText = useAccessText();
  const me = useAccount();
  const askOwner = useOwnerQuestion(me?.owner === true);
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
        setAccounts(all.toSorted((a, b) => rank(a) - rank(b)));
        setFailed(false);
        setDialog((now) => {
          const account = all.find((a) => a.id === now.account?.id);
          const me = accountNow();
          return account ? { open: now.open && me !== null && mayChange(me, account), account } : now;
        });
        return all;
      },
      () => {
        if (turn === newest.current) setFailed(true);
        return null;
      },
    );
  }, []);
  useEffect(() => void load(), [load, ownerChanged, accountsChanged, settingsChanged]);
  useLayoutEffect(() => {
    redrawn.current?.();
    redrawn.current = null;
  }, [accounts]);
  useLayoutEffect(() => {
    const { open, asked } = useSure.getState();
    const text = open && accounts ? asked?.gone?.(accounts) : undefined;
    if (text === undefined) return;
    asked?.answer(false);
    if (text) sayGone(text);
    toTitle();
  }, [accounts, me]);

  const remove = async (from: Element, { id, name, admin, minecraftName: player }: Account) => {
    const by = accountId();
    const asks = player !== undefined && operatorOn(useStore.getState().real, player).length > 0;
    let deop = asks;
    let still: Server[] = [];
    // Made again when the password is asked late: the box keeps what was chosen.
    const question = () => ({
      title: t("servers.removeTitle", { name }),
      description: t("accounts.removeHint"),
      confirmLabel: t("accounts.remove"),
      destructive: true,
      box: asks ? <DeopBox player={player} on={deop} onChange={(on) => (deop = on)} /> : undefined,
      gone: notMine({ id, name }),
    });
    const sure = await askPassword({ ...question(), plain: !admin || !passwordNeeded() });
    if (accountId() !== by) return;
    // Someone else was faster, the button is gone.
    if (!from.isConnected) toTitle();
    if (!sure) return;
    const work = async () => {
      const known = player ? operatorOn(useStore.getState().real, player) : [];
      try {
        await api.removeAccount(id);
        await load();
      } catch (error) {
        const all = await load();
        // Someone else was faster: it is gone, and what the box says still has to be done.
        if (error instanceof ConfirmError || !all || all.some((account) => account.id === id)) throw error;
      }
      if (player && deop && accountId() === by) still = await takeOperator(player, known);
    };
    const removed = await run(keyOf(id), "remove", work, { done: () => (still.length ? undefined : t("accounts.removed", { name })), failed: t("accounts.removeFailed", { name }), question }, from);
    if (removed && player && still.length && accountId() === by) sayStillOperator(player, still);
  };

  const changeOwner = async (act: OwnerAct, account: Account) => {
    const { id, name, coOwner } = account;
    const gone = (all: Account[]) => (all.some((a) => a.id === id && a.admin) ? undefined : t("accounts.gone", { name }));
    let over: string | undefined;
    const changed = await askOwner({
      title: t(`accounts.${act}Title`, { name }),
      description: t(`accounts.${act}Hint`, { name }),
      confirmLabel: t(`accounts.${act}Confirm`),
      destructive: act === "handOver",
      box: act === "handOver" && !coOwner ? (busy) => (
        <div className="instead">
          <p>{t("accounts.onlyOwner", { name })}</p>
          <Button size="sm" tone="secondary" disabled={busy} onClick={() => void changeOwner("giveOwner", account)}>
            {t("accounts.onlyOwnerInstead")}
          </Button>
        </div>
      ) : undefined,
      done: t(`accounts.${act}Done`, { name }),
      gone,
      failed: (error) => over ? "" : t(error instanceof NotOwnPasswordError ? "accounts.notOwnPassword" : `accounts.${act}Failed`, { name }),
      send: async (password) => {
        const by = accountId();
        const left = await api[act](id, password).catch(async (error: unknown) => {
          const all = await load();
          over = all && accountId() === by ? gone(all) : undefined;
          if (over) sayGone(over);
          throw error;
        });
        void load();
        return left;
      },
    });
    if (!changed) return;
    // The row is another one by now, or its button is gone.
    const button = act === "handOver" ? null : document.getElementById(crownOf(id));
    if (button) requestAnimationFrame(() => button.focus());
    else toTitle();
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
              <AccountRow key={account.id} account={account} access={accessText(account)} onEdit={() => setDialog({ open: true, account })} onRemove={(from) => void remove(from, account)} onOwner={(act) => void changeOwner(act, account)} />
            ))}
          </ListRow.Group>
          <AccountDialog {...dialog} accounts={accounts} onChanged={load} onClose={() => setDialog((now) => ({ ...now, open: false }))} />
        </>
      )}
    </div>
  );
}
