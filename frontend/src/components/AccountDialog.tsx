import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { isPassword, isUserName, roleOn } from "../access";
import { attempt } from "../actions";
import { api, ApiError, type Access, type AccessChanges, type Account, type Role } from "../api";
import i18n from "../i18n";
import { passwordProblem } from "../problem";
import { useStore } from "../store";
import type { Question } from "../sure";
import Button, { Switch } from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Select from "./beyond/primitives/select";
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

/** What stands above the password. Without `before` it is a new account. */
function questionFor(name: string, before: Account | null, { admin: given, servers = {}, password }: Changes): Question {
  const wasAdmin = before?.admin ?? false;
  const admin = given ?? wasAdmin;
  const roles = !password || Object.entries(servers).some(([id, role]) => role !== roleOn(before?.servers ?? {}, id));
  const about = admin && !wasAdmin ? "makeAdmin" : wasAdmin && !admin ? "takeAdmin" : !before ? "addAccount" : !roles ? "setPassword" : admin ? "changeAdminRoles" : "changeRoles";
  const too = before && password && about !== "setPassword";
  return {
    title: i18n.t(`accounts.${about}`, { name }),
    description: [i18n.t(`accounts.${about}Hint`, { name }), too && i18n.t("accounts.passwordToo")].filter(Boolean).join(" "),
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
  const adminSwitch = useRef<HTMLButtonElement>(null);
  const shownAdmin = useRef(isAdmin);
  useLayoutEffect(() => {
    // Someone else made them one: the role that had the focus is gone.
    if (isAdmin && !shownAdmin.current && document.activeElement === document.body) adminSwitch.current?.focus();
    shownAdmin.current = isAdmin;
  }, [isAdmin]);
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
    // Someone new has no role to take, so there is no null.
    const work = () => (account ? api.changeAccount(account.id, changes) : api.addAccount({ name: wanted, password, admin: isAdmin, servers: (changes.servers ?? {}) as Access["servers"] }));
    // Someone else can have changed it since: the question is about what it is when it is asked.
    let now = account;
    const load = async () => void (now = (await onChanged())?.find((a) => a.id === account?.id) ?? now);
    let refused: typeof found | undefined;
    const failed = (error: unknown) => {
      const password = passwordProblem(error);
      const taken = !account && error instanceof ApiError && error.code === "taken";
      if (!password && !taken) return t(account ? "accounts.changeFailed" : "accounts.addFailed");
      refused = { name: taken ? t("accounts.nameTaken") : undefined, password };
      return null;
    };
    const saved = await attempt(() => work().finally(load), {
      done: t(account ? "accounts.changed" : "accounts.added", { name: wanted }),
      failed,
      question: () => questionFor(wanted, now, changes),
    });
    onBusy(false);
    if (saved) onClose();
    else if (refused) show(refused);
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
      <Field label={t("accounts.admin")} hint={t("accounts.adminHint")} layout="inline">
        <Switch ref={adminSwitch} checked={isAdmin} onCheckedChange={(on) => setAdmin(on === wasAdmin ? undefined : on)} />
      </Field>
      {!isAdmin && servers.length > 0 && (
        <div className="stack" role="group" aria-label={t("servers.title")}>
          <p>{t("accounts.rolesHint")}</p>
          {servers.map((server) => (
            <Field key={server.id} label={server.name} layout="inline">
              <Select
                value={(Object.hasOwn(roles, server.id) ? roles[server.id] : roleOf(server.id)) ?? "none"}
                options={(["none", "helper", "moderator"] as const).map((value) => ({ value, label: t(`accounts.role.${value}`) }))}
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
