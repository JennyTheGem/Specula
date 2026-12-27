import { useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { isPassword, isUserName, roleOn } from "../access";
import { attempt } from "../actions";
import { api, type Account, type Role } from "../api";
import { useStore } from "../store";
import Button, { Switch } from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Select from "./beyond/primitives/select";
import NewPassword from "./NewPassword";

type Shared = {
  /** Null adds a new one. */
  account: Account | null;
  accounts: Account[];
  onChanged: () => Promise<void>;
  onClose: () => void;
};

function Form({ account, accounts, onChanged, onClose, busy, onBusy }: Shared & { busy: boolean; onBusy: (busy: boolean) => void }) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [admin, setAdmin] = useState(account?.admin ?? false);
  const [roles, setRoles] = useState<Account["servers"]>(account?.servers ?? {});
  const [errors, setErrors] = useState<{ name?: string; password?: string }>({});

  const give = (id: string, role: string) =>
    setRoles(({ [id]: _old, ...others }) => (role === "none" ? others : { ...others, [id]: role as Role }));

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
    flushSync(() => setErrors(found));
    // It can be out of sight, far above the button.
    if (found.name || found.password) return event.currentTarget.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    onBusy(true);
    const work = () => (account ? api.changeAccount(account.id, { password: password || undefined, admin, servers: roles }) : api.addAccount({ name: wanted, password, admin, servers: roles }));
    const saved = await attempt(() => work().finally(onChanged), {
      done: t(account ? "accounts.changed" : "accounts.added", { name: wanted }),
      failed: t(account ? "accounts.changeFailed" : "accounts.addFailed"),
      question: {
        title: t(!admin ? "accounts.takeAdmin" : account?.admin && password ? "accounts.adminPassword" : "accounts.makeAdmin", { name: wanted }),
        description: [t(admin ? "accounts.makeAdminHint" : "accounts.takeAdminHint"), account && password && admin !== account.admin && t("accounts.passwordToo")].filter(Boolean).join(" "),
        confirmLabel: t(account ? "accounts.save" : "accounts.add"),
      },
    });
    onBusy(false);
    if (saved) onClose();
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
        <Switch checked={admin} onCheckedChange={setAdmin} />
      </Field>
      {!admin && servers.length > 0 && (
        <div className="stack" role="group" aria-label={t("servers.title")}>
          <p>{t("accounts.rolesHint")}</p>
          {servers.map((server) => (
            <Field key={server.id} label={server.name} layout="inline">
              <Select
                value={roleOn(roles, server.id) ?? "none"}
                options={(["none", "helper", "moderator"] as const).map((value) => ({ value, label: t(`accounts.role.${value}`) }))}
                onValueChange={(role) => give(server.id, role)}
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
