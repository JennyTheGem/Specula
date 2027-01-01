import { useEffect, useRef, useState, type RefObject, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { api } from "../api";
import { problemText, waitOf } from "../problem";
import { accountId, isHeldBack, passwordConfirmed, useAccount } from "../store";
import { wasForSomeoneElse } from "../someoneElse";
import { useSure } from "../sure";
import { useWait } from "../useWait";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { alertCircle } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import PasswordInput from "./beyond/primitives/passwordInput";
import { toast } from "./beyond/primitives/toast";
import NextTry from "./NextTry";

type Props = { cancel: RefObject<HTMLButtonElement | null>; busy: boolean; onBusy: () => void; onDone: () => void };

function Form({ cancel, busy, onBusy, onDone }: Props) {
  const { t } = useTranslation();
  const asked = useSure((s) => s.asked)!;
  const name = useAccount()?.name;
  const field = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string>();
  const { waiting, left: untilNext, start } = useWait(field);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || waiting) return;
    if (asked.plain) return asked.answer(true);
    field.current?.focus();
    if (!password) return setProblem(t("login.passwordMissing"));
    setProblem(undefined);
    onBusy();
    const from = accountId();
    const failed = (error?: unknown) => (typeof asked.failed === "function" ? asked.failed(error) : asked.failed);
    const fail = (text: string, left = failed(), wait = 0) => {
      const now = useSure.getState();
      if (now.open && now.asked === asked) {
        if (wait) start(wait);
        else setProblem(text);
      }
      // Left meanwhile, with the back button. What was sent still has to say how it went.
      else if (left && accountId() === from) toast.error(left);
    };
    try {
      const left = await (asked.send ? asked.send(password) : api.confirmPassword(asked.account, password));
      // Signed out meanwhile: the next session has not typed it.
      if (accountId() !== from) return onDone();
      setPassword("");
      if (left === null) fail(t("confirm.wrong"));
      else {
        passwordConfirmed(left);
        asked.answer(true);
      }
    } catch (error) {
      if (await wasForSomeoneElse(asked.account, error)) {
        setPassword("");
        asked.answer(false);
        return onDone();
      }
      const text = failed(error);
      if (accountId() === from && !isHeldBack(error)) fail(problemText(error, text), text, waitOf(error));
    }
    onDone();
  };

  const error = waiting ? t("login.wait") : problem;
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {!asked.plain && (
        <>
          {/* Tells a password manager whose password it is. */}
          <input hidden readOnly name="username" autoComplete="username" value={name ?? ""} />
          <Field label={t("confirm.password")} hint={error ? undefined : t(asked.send ? "confirm.always" : "confirm.hint")} error={error}>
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
          <NextTry left={untilNext} />
        </>
      )}
      {typeof asked.box === "function" ? asked.box(busy) : asked.box}
      <Dialog.Actions>
        <Button ref={cancel} tone="secondary" disabled={busy} onClick={() => asked.answer(false)}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone={asked.destructive ? "danger" : "primary"} disabled={waiting} focusableWhenDisabled status={busy ? "loading" : "idle"}>
          {asked.confirmLabel ?? t("confirm.submit")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

/** A question that only the password answers, or a plain one with a box. askSure and attempt open it. */
export default function PasswordDialog() {
  const { asked, open } = useSure();
  // Which question waits for its answer. An old one never holds up a newer one.
  const [waiting, setWaiting] = useState<number | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const account = useAccount()?.id;
  const { pathname } = useLocation();
  // Signed out, someone else signed in, or on another page (the back button).
  useEffect(() => () => useSure.getState().asked?.answer(false), [account, pathname]);

  if (!asked) return null;
  const { id } = asked;
  const busy = waiting === id;
  return (
    <Dialog
      open={open}
      onClose={() => asked.answer(false)}
      dismissible={!busy}
      role="alertdialog"
      title={asked.title}
      description={asked.description}
      // As in confirm(): the safe answer, not the box.
      initialFocus={asked.plain ? cancel : undefined}
      restoreFocus={asked.back}
      icon={asked.destructive ? <DrawnIcon icon={alertCircle} filled play="off" /> : undefined}
      className={asked.destructive ? "beyDialog__card--danger" : undefined}
    >
      {/* What was typed never goes to a newer question. */}
      <Form key={id} cancel={cancel} busy={busy} onBusy={() => setWaiting(id)} onDone={() => setWaiting((now) => (now === id ? null : now))} />
    </Dialog>
  );
}
