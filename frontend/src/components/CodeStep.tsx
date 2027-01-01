import { useEffect, useRef, useState, type ClipboardEvent, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api";
import { codeKind } from "../codeKind";
import { problemText, waitOf } from "../problem";
import { setSession, signInCode, useStore } from "../store";
import { useWait } from "../useWait";
import { useBackButtonDismiss } from "./beyond/overlay/useBackButtonDismiss";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import OtpInput from "./beyond/primitives/otpInput";
import { announce } from "./beyond/state/announce";
import NextTry from "./NextTry";

/** Codes change every 30 seconds, and one step to each side still counts. */
const CLOCK_OFF = 30_000;

type Props = {
  step: { name: string; until: number };
  /** Back to the password. */
  onBack: () => void;
  /** The same, because no code counts any more. */
  onOver: () => void;
};

/** The entry in the browser's history that its back button takes. Login.tsx looks for the mark. */
function BackEntry({ onBack }: { onBack: () => void }) {
  useBackButtonDismiss(true, onBack);
  useEffect(() => window.history.replaceState({ ...window.history.state, codeStep: true }, ""), []);
  return null;
}

/** The second step of a sign in with two-factor on. */
export default function CodeStep({ step, onBack, onOver }: Props) {
  const { t } = useTranslation();
  const { name, until } = step;
  const field = useRef<HTMLInputElement>(null);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<"codeShort" | "codeWrong" | "recoveryShort" | "recoveryWrong">();
  const [clockOff, setClockOff] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { waiting, left, start } = useWait(field);
  // A recovery code counts also while the digits have to wait.
  const blocked = waiting && !recovery;
  /** A new number is a new entry, null is none. */
  const [entry, setEntry] = useState<number | null>(0);
  // Like the page's own button it does nothing while a code is on its way, and there has to be a next time.
  const backPressed = () => (busy ? setEntry((now) => (now === null ? null : now + 1)) : onBack());
  /** Takes the entry away before the page moves on, or the first press of back would do nothing there. */
  const leave = () =>
    new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      setTimeout(resolve, 300);
      setEntry(null);
    });

  // Focus is in the field, so nobody would hear it.
  useEffect(() => announce(`${t("login.codeTitle")}. ${t("login.codeIntro", { name })}`), [t, name]);

  const over = useRef(onOver);
  useEffect(() => {
    over.current = onOver;
  });
  useEffect(() => {
    // What was sent in time decides first.
    if (busy) return;
    const timer = setTimeout(() => over.current(), Math.max(0, until - performance.now()));
    return () => clearTimeout(timer);
  }, [until, busy]);

  const forget = () => {
    setProblem(undefined);
    setClockOff(false);
    setFailed(undefined);
  };

  const empty = () => {
    // The cells only draw the caret anew when it moves.
    field.current?.setSelectionRange(0, 1);
    setCode("");
  };

  const send = async (typed: string) => {
    if (busy || blocked) return;
    forget();
    field.current?.focus();
    if (codeKind(typed) !== (recovery ? "recovery" : "app")) return setProblem(recovery ? "recoveryShort" : "codeShort");
    setBusy(true);
    try {
      const wrong = await signInCode(typed, leave);
      if (!wrong) return;
      empty();
      setProblem(recovery ? "recoveryWrong" : "codeWrong");
      setClockOff(!recovery && wrong.clockOff > CLOCK_OFF);
    } catch (error) {
      if (error instanceof ApiError && error.code === "expired") {
        // Another tab can have signed in the same person meanwhile.
        const session = await api.session().catch(() => null);
        // Left meanwhile: that page says nothing about this.
        if (useStore.getState().codeStep !== step) return;
        if (session?.status === "signedIn" && session.account.name.toLowerCase() === name.toLowerCase()) {
          await leave();
          setSession(session);
        } else over.current();
        return;
      }
      const wait = recovery ? 0 : waitOf(error);
      if (wait) {
        empty();
        start(wait);
      } else setFailed(problemText(error));
    } finally {
      setBusy(false);
    }
  };

  const change = (value: string) => {
    setCode(value);
    forget();
  };
  const paste = (event: ClipboardEvent) => {
    const text = event.clipboardData.getData("text");
    // No code of the app. The cells would keep its digits and send them.
    if (!/[a-z]/i.test(text)) return;
    event.preventDefault();
    if (busy) return;
    setRecovery(true);
    change(text);
  };
  const error = blocked ? "codeWait" : problem;
  const shared = { ref: field, autoFocus: true, value: code };
  return (
    <>
      {entry !== null && <BackEntry key={entry} onBack={backPressed} />}
      <div className="joinHead">
        <h1>{t("login.codeTitle")}</h1>
        <p>{t("login.codeIntro", { name })}</p>
      </div>
      <form
        className="stack"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          void send(code);
        }}
        noValidate
      >
        {failed && <Alert tone="danger">{failed}</Alert>}
        {clockOff && <Alert tone="warning">{t("login.clockOff")}</Alert>}
        <Field key={String(recovery)} label={t(recovery ? "login.recovery" : "login.code")} hint={recovery && !error ? t("login.recoveryHint") : undefined} error={error && t(`login.${error}`)}>
          {recovery ? (
            <Input {...shared} name="recovery" readOnly={busy} onChange={(e) => change(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          ) : (
            <OtpInput {...shared} className="codeInput" name="code" group={3} status={busy ? "loading" : problem ? "error" : "idle"} onValueChange={change} onPaste={paste} onComplete={(typed) => void send(typed)} />
          )}
        </Field>
        <Button type="submit" tone="solid" size="lg" fullWidth disabled={blocked} focusableWhenDisabled status={busy ? "loading" : "idle"}>
          {t("login.submit")}
        </Button>
        {!recovery && <NextTry left={left} />}
      </form>
      <div className="codeWays">
        <Button
          tone="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            setRecovery(!recovery);
            change("");
          }}
        >
          {t(recovery ? "login.useApp" : "login.useRecovery")}
        </Button>
        <Button tone="ghost" size="sm" disabled={busy} onClick={onBack}>
          {t("login.backToPassword")}
        </Button>
      </div>
    </>
  );
}
