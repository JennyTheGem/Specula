import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { api } from "../api";
import { passwordConfirmed, useAccount } from "../store";
import { useSure } from "../sure";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { alertCircle } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import PasswordInput from "./beyond/primitives/passwordInput";

type Props = { busy: boolean; onBusy: (busy: boolean) => void };

function Form({ busy, onBusy }: Props) {
  const { t } = useTranslation();
  const asked = useSure((s) => s.asked)!;
  const name = useAccount()?.name;
  const field = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string>();

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    field.current?.focus();
    if (!password) return setProblem(t("login.passwordMissing"));
    setProblem(undefined);
    onBusy(true);
    try {
      const left = await api.confirmPassword(password);
      setPassword("");
      if (left === null) setProblem(t("confirm.wrong"));
      else {
        passwordConfirmed(left);
        asked.answer(true);
      }
    } catch {
      setProblem(t("login.failed"));
    }
    onBusy(false);
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      {/* Tells a password manager whose password it is. */}
      <input hidden readOnly name="username" autoComplete="username" value={name ?? ""} />
      <Field label={t("confirm.password")} hint={problem ? undefined : t("confirm.hint")} error={problem}>
        <PasswordInput
          ref={field}
          autoFocus
          name="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setProblem(undefined);
          }}
          autoComplete="current-password"
          showLabel={t("login.show")}
          capsLockLabel={t("login.caps")}
        />
      </Field>
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClick={() => asked.answer(false)}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone={asked.destructive ? "danger" : "primary"} status={busy ? "loading" : "idle"}>
          {asked.confirmLabel ?? t("confirm.submit")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

/** A question that only the password answers. askSure and attempt open it. */
export default function PasswordDialog() {
  const { asked, open } = useSure();
  const [busy, setBusy] = useState(false);
  const account = useAccount()?.id;
  const { pathname } = useLocation();
  // Signed out, someone else signed in, or on another page (the back button).
  useEffect(() => () => useSure.getState().asked?.answer(false), [account, pathname]);

  if (!asked) return null;
  return (
    <Dialog
      open={open}
      onClose={() => asked.answer(false)}
      dismissible={!busy}
      role="alertdialog"
      title={asked.title}
      description={asked.description}
      icon={asked.destructive ? <DrawnIcon icon={alertCircle} filled play="off" /> : undefined}
      className={asked.destructive ? "beyDialog__card--danger" : undefined}
    >
      {/* What was typed never goes to a newer question. */}
      <Form key={asked.id} busy={busy} onBusy={setBusy} />
    </Dialog>
  );
}
