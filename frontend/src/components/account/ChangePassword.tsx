import { useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { isPassword } from "../../access";
import { api, SamePasswordError } from "../../api";
import { passwordProblem, problemText, waitOf } from "../../problem";
import { accountId, accountNow, applyEvent, askWho, passwordConfirmed, reconnect, useAccount } from "../../store";
import { isSomeoneElse, wasForSomeoneElse } from "../../someoneElse";
import { useWait } from "../../useWait";
import Button from "../beyond/primitives/button";
import Dialog from "../beyond/primitives/dialog";
import Field from "../beyond/primitives/field";
import PasswordInput from "../beyond/primitives/passwordInput";
import { toast } from "../beyond/primitives/toast";
import NewPassword from "../NewPassword";
import NextTry from "../NextTry";
import { useCodeField } from "../useCodeField";

type Props = { onClose: () => void };
/** children: its buttons, blocked while the next try does not count yet. currentHint: which password is meant. */
type FormProps = { busy: boolean; onBusy: (busy: boolean) => void; onDone?: () => void; currentHint?: string; children: (blocked: boolean) => ReactNode };

/** It can also have failed because another tab changed the password, or because the session is over. */
const meanwhile = () => askWho().catch(() => {});

export function ChangePasswordForm({ busy, onBusy, onDone, currentHint, children }: FormProps) {
  const { t } = useTranslation();
  const account = useAccount();
  const name = account?.name;
  /** Whom the form was opened for. */
  const [from] = useState(() => accountId() ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const field = useRef<HTMLInputElement>(null);
  const { waiting, left: untilNext, start } = useWait(field);
  const code = useCodeField();
  const blocked = waiting && !code.mayGo;
  const currentError = errors.current ?? (waiting ? code.wait : undefined);

  const save = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || blocked) return;
    const { elements } = event.currentTarget;
    const show = (found: typeof errors) => {
      setErrors(found);
      const field = elements.namedItem(found.current ? "password" : "new-password");
      if (field instanceof HTMLElement) field.focus();
    };
    const found = { current: current ? undefined : t("login.passwordMissing"), next: isPassword(next, name ?? "") ? undefined : t("setup.passwordError") };
    if (found.current || found.next) return show(found);
    if (!code.check()) return;
    const typed = code.typed(current);
    const same = () => accountId() === from && accountNow()?.ownPassword === account?.ownPassword;
    onBusy(true);
    try {
      // Someone else can be signed in by now, in another window. The backend looks too: they can come after this answer.
      await askWho();
      if (!same()) return void isSomeoneElse(from);
      const left = await api.changePassword(from, typed, next);
      if (left === null) {
        await meanwhile();
        setCurrent("");
        code.clear();
        show({ current: code.wrong });
      } else {
        // The session can be over by now, and the next one is not this person's, nor is the news.
        if (accountId() === from) {
          passwordConfirmed(left);
          // The event can be missing without live data.
          applyEvent({ type: "password", own: true });
          // The session has a new cookie, and the stream of the old one ends.
          reconnect();
          toast.success(t("account.changed"));
        }
        onDone?.();
      }
    } catch (error) {
      if (await wasForSomeoneElse(from, error)) {
        setCurrent("");
        setNext("");
        code.clear();
        field.current?.focus();
        return onDone?.();
      }
      await meanwhile();
      const wait = waitOf(error);
      const refused = error instanceof SamePasswordError ? t("account.same") : passwordProblem(error);
      if (!same()) return;
      // Password and code were right, so that one is used up.
      if (error instanceof SamePasswordError) code.clear();
      if (refused) show({ next: refused });
      else if (wait) {
        code.refused();
        start(wait);
      } else toast.error(problemText(error, t("account.changeFailed")));
    } finally {
      onBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={save} noValidate>
      {/* Tells a password manager whose password it is. */}
      <input hidden readOnly name="username" autoComplete="username" value={name ?? ""} />
      <Field label={t("account.current")} hint={currentError ? undefined : currentHint} error={currentError}>
        <PasswordInput
          ref={field}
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
      {code.input(() => setErrors((now) => ({ ...now, current: undefined })))}
      <NextTry left={untilNext} />
      {children(blocked)}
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
        {(waiting) => (
          <Dialog.Actions>
            <Button tone="secondary" disabled={busy} onClick={onClose}>
              {t("power.cancel")}
            </Button>
            <Button type="submit" tone="primary" disabled={waiting} focusableWhenDisabled status={busy ? "loading" : "idle"}>
              {t("account.change")}
            </Button>
          </Dialog.Actions>
        )}
      </ChangePasswordForm>
    </Dialog>
  );
}
