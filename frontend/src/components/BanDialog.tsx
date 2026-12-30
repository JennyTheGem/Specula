import { useEffect, useRef, useState, type RefObject, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { BAN_TIMES, spanText } from "../banTime";
import { MAX_REASON } from "../playerName";
import { useAccount } from "../store";
import { useBan } from "../sure";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { alertCircle } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Checkbox from "./beyond/primitives/checkbox";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import "./bans.css";

type Props = { field: RefObject<HTMLInputElement | null>; lasts: number | null; setLasts: (lasts: number | null) => void };

function Form({ field, lasts, setLasts }: Props) {
  const { t, i18n } = useTranslation();
  const asked = useBan((s) => s.asked)!;
  const [reason, setReason] = useState("");
  const [inDiscord, setInDiscord] = useState(false);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    asked.answer({ reason, lasts, inDiscord: (inDiscord && asked.discord) || null });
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
      <Field label={t("bans.how")}>
        <Button.Group type="switcher" tone="field" className="banTimes" value={String(lasts)} onValueChange={(value) => setLasts(value === "null" ? null : Number(value))}>
          {BAN_TIMES.map((time) => (
            <Button key={String(time)} value={String(time)}>
              {time === null ? t("bans.forever") : spanText(time, i18n.resolvedLanguage)}
            </Button>
          ))}
        </Button.Group>
      </Field>
      {asked.discord && <Checkbox checked={inDiscord} onCheckedChange={setInDiscord}>{t("bans.inDiscord", asked.discord)}</Checkbox>}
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

/** The ban question, askBan opens it. BeyondUI's prompt() has no red button and only one field. */
export default function BanDialog() {
  const { t, i18n } = useTranslation();
  const { asked, open } = useBan();
  const field = useRef<HTMLInputElement>(null);
  const account = useAccount()?.id;
  const { pathname } = useLocation();
  // Each question starts at forever.
  const [picked, setPicked] = useState<{ id: number; lasts: number | null }>();
  // Signed out, someone else signed in, or on another page (the back button).
  useEffect(() => () => useBan.getState().asked?.answer(null), [account, pathname]);

  if (!asked) return null;
  const lasts = picked?.id === asked.id ? picked.lasts : null;
  return (
    <Dialog
      open={open}
      onClose={() => asked.answer(null)}
      role="alertdialog"
      title={t("players.banTitle", { name: asked.name })}
      description={lasts === null ? t("players.banHint", { name: asked.name }) : t("bans.hint", { name: asked.name, time: spanText(lasts, i18n.resolvedLanguage) })}
      icon={<DrawnIcon icon={alertCircle} filled play="off" />}
      className="beyDialog__card--danger"
      initialFocus={field}
    >
      {/* What was typed never goes to a newer question. */}
      <Form key={asked.id} field={field} lasts={lasts} setLasts={(next) => setPicked({ id: asked.id, lasts: next })} />
    </Dialog>
  );
}
