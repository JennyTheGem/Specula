import { useEffect, useRef, useState, type RefObject, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { MAX_REASON } from "../playerName";
import { useAccount } from "../store";
import { useBan } from "../sure";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { alertCircle } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";

function Form({ field }: { field: RefObject<HTMLInputElement | null> }) {
  const { t } = useTranslation();
  const asked = useBan((s) => s.asked)!;
  const [reason, setReason] = useState("");

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    asked.answer(reason);
  };

  return (
    <form className="stack" onSubmit={submit}>
      <Field label={t("players.reason")} marks="required">
        <Input
          ref={field}
          value={reason}
          maxLength={MAX_REASON}
          onChange={(e) => setReason(e.target.value)}
          // A held Enter that opened the question must not answer it too.
          onKeyDown={(e) => e.key === "Enter" && e.repeat && e.preventDefault()}
        />
      </Field>
      <Dialog.Actions>
        <Button tone="secondary" onClick={() => asked.answer(null)}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="danger">
          {t("players.ban")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

/** The ban question, askBan opens it. BeyondUI's prompt() has no red button. */
export default function BanDialog() {
  const { t } = useTranslation();
  const { asked, open } = useBan();
  const field = useRef<HTMLInputElement>(null);
  const account = useAccount()?.id;
  const { pathname } = useLocation();
  // Signed out, someone else signed in, or on another page (the back button).
  useEffect(() => () => useBan.getState().asked?.answer(null), [account, pathname]);

  if (!asked) return null;
  return (
    <Dialog
      open={open}
      onClose={() => asked.answer(null)}
      role="alertdialog"
      title={t("players.banTitle", { name: asked.name })}
      description={t("players.banHint", { name: asked.name })}
      icon={<DrawnIcon icon={alertCircle} filled play="off" />}
      className="beyDialog__card--danger"
      initialFocus={field}
    >
      {/* What was typed never goes to a newer question. */}
      <Form key={asked.id} field={field} />
    </Dialog>
  );
}
