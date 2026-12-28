import { useState, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { isPassword } from "../../access";
import { api, SamePasswordError } from "../../api";
import { accountId, accountNow, applyEvent, passwordConfirmed, readAgain, useAccount } from "../../store";
import Button from "../beyond/primitives/button";
import Dialog from "../beyond/primitives/dialog";
import Field from "../beyond/primitives/field";
import PasswordInput from "../beyond/primitives/passwordInput";
import { toast } from "../beyond/primitives/toast";
import NewPassword from "../NewPassword";

type Props = { onClose: () => void };
/** children: its buttons. currentHint: which password is meant. */
type FormProps = { busy: boolean; onBusy: (busy: boolean) => void; onDone?: () => void; currentHint?: string; children: ReactNode };

/** It can also have failed because another tab changed the password, or because the session is over. */
const meanwhile = () => readAgain().catch(() => {});

export function ChangePasswordForm({ busy, onBusy, onDone, currentHint, children }: FormProps) {
  const { t } = useTranslation();
  const account = useAccount();
  const name = account?.name;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});

  const save = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const { elements } = event.currentTarget;
    const show = (found: typeof errors) => {
      setErrors(found);
      const field = elements.namedItem(found.current ? "password" : "new-password");
      if (field instanceof HTMLElement) field.focus();
    };
    const found = { current: current ? undefined : t("login.passwordMissing"), next: isPassword(next, name ?? "") ? undefined : t("setup.passwordError") };
    if (found.current || found.next) return show(found);
    const from = accountId();
    const same = () => accountId() === from && accountNow()?.ownPassword === account?.ownPassword;
    onBusy(true);
    try {
      // Someone else can be signed in by now, in another window: it would change their password.
      await readAgain();
      if (!same()) return;
      const left = await api.changePassword(current, next);
      if (left === null) {
        await meanwhile();
        setCurrent("");
        show({ current: t("confirm.wrong") });
      } else {
        // The session can be over by now, and the next one is not this person's, nor is the news.
        if (accountId() === from) {
          passwordConfirmed(left);
          // The event can be missing without live data.
          applyEvent({ type: "password", own: true });
          toast.success(t("account.changed"));
        }
        onDone?.();
      }
    } catch (error) {
      await meanwhile();
      if (error instanceof SamePasswordError) show({ next: t("account.same") });
      else if (same()) toast.error(t("account.changeFailed"));
    } finally {
      onBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={save} noValidate>
      {/* Tells a password manager whose password it is. */}
      <input hidden readOnly name="username" autoComplete="username" value={name ?? ""} />
      <Field label={t("account.current")} hint={errors.current ? undefined : currentHint} error={errors.current}>
        <PasswordInput
          autoFocus
          name="password"
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
            setErrors((now) => ({ ...now, current: undefined }));
          }}
          autoComplete="current-password"
          showLabel={t("login.show")}
          capsLockLabel={t("login.caps")}
        />
      </Field>
      <NewPassword
        value={next}
        label={t("account.new")}
        hint={t("setup.passwordHint")}
        error={errors.next}
        onChange={(value) => {
          setNext(value);
          setErrors((now) => ({ ...now, next: undefined }));
        }}
      />
      {children}
    </form>
  );
}

/** The own password. It asks for the current one itself, so the backend never asks again. */
export default function ChangePassword({ open, onClose }: Props & { open: boolean }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onClose={onClose} dismissible={!busy} title={t("account.change")} description={t("account.passwordHint")}>
      <ChangePasswordForm busy={busy} onBusy={setBusy} onDone={onClose}>
        <Dialog.Actions>
          <Button tone="secondary" disabled={busy} onClick={onClose}>
            {t("power.cancel")}
          </Button>
          <Button type="submit" tone="primary" status={busy ? "loading" : "idle"}>
            {t("account.change")}
          </Button>
        </Dialog.Actions>
      </ChangePasswordForm>
    </Dialog>
  );
}
