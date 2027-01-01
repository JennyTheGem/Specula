import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Typed } from "../api";
import { codeKind } from "../codeKind";
import { useAccount } from "../store";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";

/** What a question for the password asks beside it with two-factor on: one field for the digits and for a recovery code. Without it there is no field, and nothing changes. */
export function useCodeField() {
  const { t } = useTranslation();
  const needed = useAccount()?.twoFactor === true;
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [short, setShort] = useState(false);
  /** Wrong tries of this session hold up every kind of code. */
  const [recoveryWaits, setRecoveryWaits] = useState(false);
  return {
    /** Goes into the call. */
    typed: (password: string): Typed => ({ password, code: needed ? code : null }),
    wrong: t(needed ? "confirm.wrongCode" : "confirm.wrong"),
    wait: t(needed && !recoveryWaits ? "login.codeWait" : "login.wait"),
    /** A recovery code counts also while the digits have to wait, until one is refused too. */
    mayGo: needed && !recoveryWaits && codeKind(code) === "recovery",
    /** What was sent has to wait. Digits are too old by then, a recovery code stays good. */
    refused() {
      const recovery = codeKind(code) === "recovery";
      setRecoveryWaits(recovery);
      if (!recovery) setCode("");
    },
    /** False for what can be no code. Then the field says so and has the focus. */
    check() {
      const fits = !needed || codeKind(code) !== null;
      setShort(!fits);
      if (!fits) field.current?.focus();
      return fits;
    },
    clear: () => setCode(""),
    /** edited: something else was typed. */
    input: (edited?: () => void) =>
      needed && (
        <Field label={t("login.code")} hint={short ? undefined : t("confirm.codeHint")} error={short ? t("confirm.codeShort") : undefined}>
          <Input
            ref={field}
            name="code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setShort(false);
              edited?.();
            }}
            autoComplete="one-time-code"
            autoCapitalize="off"
            spellCheck={false}
          />
        </Field>
      ),
  };
}
