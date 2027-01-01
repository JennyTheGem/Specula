import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { isPassword, isUserName, roleOn } from "../access";
import { attempt } from "../actions";
import { api, ApiError, ConfirmError, type Access, type AccessChanges, type Account, type Role, type Server } from "../api";
import i18n from "../i18n";
import { namesOf, operatorOn, sayStillOperator, takeOperator } from "../operators";
import { notMine } from "../ownerQuestion";
import { passwordProblem } from "../problem";
import { accountId, useStore } from "../store";
import type { Question } from "../sure";
import Button, { Switch } from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Select from "./beyond/primitives/select";
import DeopBox from "./DeopBox";
import NewPassword from "./NewPassword";

type Shared = {
  /** As it is now, also while the form is open. Null adds a new one. */
  account: Account | null;
  accounts: Account[];
  /** Loads them again, null when that failed. */
  onChanged: () => Promise<Account[] | null>;
  onClose: () => void;
};

type Changes = AccessChanges & { password?: string };

const OTHERS = ["moderator", "helper"] as const;
const ROLES = ["admin", ...OTHERS] as const;

/** What stands above the password. Without `before` it is a new account. */
function questionFor(name: string, before: Account | null, { admin: given, servers = {}, password }: Changes): Question {
  const wasAdmin = before?.admin ?? false;
  const admin = given ?? wasAdmin;
  const roles = !password || Object.entries(servers).some(([id, role]) => role !== roleOn(before?.servers ?? {}, id));
  const list = (parts: string[]) => new Intl.ListFormat(i18n.resolvedLanguage).format(parts);
  // As an overall admin none of the roles counts, so one that ends brings back the saved ones too.
  const had = (id: string) => (wasAdmin ? null : roleOn(before?.servers ?? {}, id));
  const gets = (id: string) => (Object.hasOwn(servers, id) ? servers[id] : roleOn(before?.servers ?? {}, id));
  const changed = admin ? [] : useStore.getState().servers.filter(({ id }) => gets(id) !== had(id));
  const named = (role: Role | null) => namesOf(changed.filter(({ id }) => gets(id) === role));
  const makes = !wasAdmin && named("admin");
  const lost = named(null);
  // The title says it already.
  const others = (makes ? OTHERS : ROLES).flatMap((role) => (named(role) ? [i18n.t(`accounts.on.${role}`, { servers: named(role) })] : []));
  const about = admin && !wasAdmin ? "makeAdmin" : wasAdmin && !admin ? "takeAdmin" : makes ? "makeServerAdmin" : !before ? "addAccount" : !roles ? "setPassword" : admin ? "changeAdminRoles" : "changeRoles";
  const too = before && password && about !== "setPassword";
  return {
    title: i18n.t(`accounts.${about}`, { name, servers: makes }),
    description: [
      i18n.t(`accounts.${about}Hint`, { name }),
      others.length > 0 && i18n.t("accounts.gets", { name, roles: list(others) }),
      lost && i18n.t("accounts.loses", { name, servers: lost }),
      too && i18n.t("accounts.passwordToo"),
    ]
      .filter(Boolean)
      .join(" "),
    confirmLabel: i18n.t(before ? "accounts.save" : "accounts.add"),
  };
}

function Form({ account, accounts, onChanged, onClose, busy, onBusy }: Shared & { busy: boolean; onBusy: (busy: boolean) => void }) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  // Only what was changed in here, the rest shows the account: an old form must not give back what someone just took.
  const [admin, setAdmin] = useState<boolean>();
  const [roles, setRoles] = useState<Record<string, Role | null>>({});
  const [errors, setErrors] = useState<{ name?: string; password?: string }>({});

  const wasAdmin = account?.admin ?? false;
  const isAdmin = admin ?? wasAdmin;
  const [deop, setDeop] = useState(true);
  // Kept once Save is pressed: the name goes with the role, the box must not.
  const [sent, setSent] = useState<string>();
  const player = sent ?? (wasAdmin && !isAdmin ? account?.minecraftName : undefined);
  // An owner stays an admin. Dropped, or it would count again once someone takes that role.
  if (account?.coOwner && admin !== undefined) {
    setAdmin(undefined);
    setRoles({});
  }
  const adminSwitch = useRef<HTMLButtonElement>(null);
  const before = useRef({ isAdmin, player });
  useLayoutEffect(() => {
    // Someone else made them one, took it, or they have another Minecraft name: the role or the box that had the focus is gone.
    const left = (isAdmin && !before.current.isAdmin) || (before.current.player && player !== before.current.player);
    if (left && document.activeElement === document.body) adminSwitch.current?.focus();
    before.current = { isAdmin, player };
  }, [isAdmin, player]);
  const roleOf = (id: string) => roleOn(account?.servers ?? {}, id);
  const give = (id: string, role: Role | null) => setRoles(({ [id]: _old, ...others }) => (role === roleOf(id) ? others : { ...others, [id]: role }));

  const nameError = (wanted: string) => {
    if (account) return undefined;
    if (!isUserName(wanted)) return t("setup.nameError");
    return accounts.some((a) => a.name.toLowerCase() === wanted.toLowerCase()) ? t("accounts.nameTaken") : undefined;
  };

  const save = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const wanted = account?.name ?? name.trim();
    const found = { name: nameError(wanted), password: isPassword(password, wanted) || (account && !password) ? undefined : t("setup.passwordError") };
    const form = event.currentTarget;
    const show = (errors: typeof found) => {
      flushSync(() => setErrors(errors));
      // It can be out of sight, far above the button.
      form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    };
    show(found);
    if (found.name || found.password) return;
    // A server can be gone since its role was picked.
    const picked = Object.entries(roles).filter(([id]) => servers.some((server) => server.id === id));
    const changes: Changes = { ...(admin !== undefined && { admin }), ...(picked.length && { servers: Object.fromEntries(picked) }), ...(password && { password }) };
    if (account && !Object.keys(changes).length) return onClose();
    onBusy(true);
    setSent(player);
    // Someone new has no role to take, so there is no null.
    const work = () => (account ? api.changeAccount(account.id, changes) : api.addAccount({ name: wanted, password, admin: isAdmin, servers: (changes.servers ?? {}) as Access["servers"] }));
    // Someone else can have changed it since: the question is about what it is when it is asked.
    let now = account;
    let fresh: Account | undefined;
    const load = async () => {
      fresh = (await onChanged())?.find((a) => a.id === account?.id);
      now = fresh ?? now;
    };
    const from = accountId();
    // Without a box nobody was asked.
    const takes = player && deop && operatorOn(useStore.getState().real, player).length ? player : undefined;
    let still: Server[] = [];
    const send = async () => {
      const known = takes ? operatorOn(useStore.getState().real, takes) : [];
      let lost: unknown;
      await work().catch((error: unknown) => (lost = error));
      await load();
      // The role can be gone all the same: only the answer got lost, or someone else took it.
      if (lost && (lost instanceof ConfirmError || !takes || !fresh || fresh.admin)) throw lost;
      // Someone else can have made them an admin again.
      if (takes && !fresh?.admin && accountId() === from) still = await takeOperator(takes, known);
      const rolesThere = Object.entries(changes.servers ?? {}).every(([id, role]) => roleOn(fresh?.servers ?? {}, id) === role);
      // Nothing tells whether a new password was saved.
      if (lost && (changes.password || !rolesThere)) throw lost;
    };
    let refused: typeof found | undefined;
    const failed = (error: unknown) => {
      const password = passwordProblem(error);
      const taken = !account && error instanceof ApiError && error.code === "taken";
      if (!password && !taken) return t(account ? "accounts.changeFailed" : "accounts.addFailed");
      refused = { name: taken ? t("accounts.nameTaken") : undefined, password };
      return null;
    };
    const saved = await attempt(send, {
      about: `account:${wanted}`,
      done: () => (still.length ? undefined : t(account ? "accounts.changed" : "accounts.added", { name: wanted })),
      failed,
      question: () => ({ ...questionFor(wanted, now, changes), gone: account ? notMine(account) : undefined }),
    });
    onBusy(false);
    if (takes && still.length && accountId() === from) sayStillOperator(takes, still, saved);
    if (saved) return onClose();
    setSent(undefined);
    if (refused) show(refused);
  };

  return (
    <form className="stack" onSubmit={save} noValidate>
      {!account && (
        <Field label={t("login.name")} error={errors.name}>
          <Input
            value={name}
            maxLength={32}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => {
              setName(e.target.value);
              setErrors((now) => ({ ...now, name: undefined }));
            }}
          />
        </Field>
      )}
      <NewPassword
        value={password}
        label={t(account ? "accounts.newPassword" : "login.password")}
        hint={t(account ? "accounts.newPasswordHint" : "accounts.passwordHint")}
        error={errors.password}
        onChange={(value) => {
          setPassword(value);
          setErrors((now) => ({ ...now, password: undefined }));
        }}
      />
      <Field label={t("accounts.allServers")} hint={t(account?.coOwner ? "accounts.ownerIsAdmin" : "accounts.adminHint", { name: account?.name })} layout="inline">
        <Switch ref={adminSwitch} checked={isAdmin} readOnly={account?.coOwner} onCheckedChange={(on) => setAdmin(on === wasAdmin ? undefined : on)} />
      </Field>
      {player && <DeopBox key={player} player={player} on={deop} onChange={setDeop} readOnly={busy} />}
      {!isAdmin && servers.length > 0 && (
        <div className="stack" role="group" aria-label={t("servers.title")}>
          <p>{t("accounts.rolesHint")}</p>
          <p>{t("accounts.serverAdminHint")}</p>
          {servers.map((server) => (
            <Field key={server.id} label={server.name} layout="inline">
              <Select
                value={(Object.hasOwn(roles, server.id) ? roles[server.id] : roleOf(server.id)) ?? "none"}
                options={(["none", "helper", "moderator", "admin"] as const).map((value) => ({ value, label: t(`accounts.role.${value}`) }))}
                onValueChange={(role) => give(server.id, role === "none" ? null : (role as Role))}
              />
            </Field>
          ))}
        </div>
      )}
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClick={onClose}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"}>
          {t(account ? "accounts.save" : "accounts.add")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

export default function AccountDialog({ open, ...shared }: Shared & { open: boolean }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const { account, onClose } = shared;
  return (
    <Dialog open={open} onClose={onClose} dismissible={!busy} title={account ? t("accounts.editName", { name: account.name }) : t("accounts.add")}>
      <Form {...shared} busy={busy} onBusy={setBusy} />
    </Dialog>
  );
}
