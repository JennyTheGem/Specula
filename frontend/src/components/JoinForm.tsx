import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import type { Api, Invite } from "../api";
import { fillText, MAX_NOTE, type JoinText } from "../api/joinPage";
import { isPlayerName } from "../playerName";
import Alert from "./beyond/primitives/alert";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { check, hourglass, link } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Textarea from "./beyond/primitives/textarea";
import ServerTile from "./ServerTile";

export type OpenInvite = Extract<Invite, { status: "open" }>;
export type JoinEnd = "sent" | "joined" | "expired" | "used";

/** An invite link can last for weeks, the countdown is for the last hour. */
const COUNTED = 60 * 60_000;

/** The server's own text in the reader's language, or null for Specula's. They speak to people from Discord, so an invite link has Specula's. */
function useOwnText(invite?: OpenInvite) {
  const { i18n } = useTranslation();
  const texts = invite?.page.texts[i18n.resolvedLanguage === "de" ? "de" : "en"];
  const name = invite?.discord ?? null;
  return (key: JoinText) => (invite && name !== null && texts?.[key].trim() ? fillText(texts[key].trim(), { server: invite.server, name }) : null);
}

export function JoinOutcome({ end, invite }: { end: JoinEnd; invite?: OpenInvite }) {
  const { t } = useTranslation();
  const own = useOwnText(invite);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const icon: Record<JoinEnd, ReactNode> = { sent: <DrawnIcon icon={check} play="off" />, joined: <DrawnIcon icon={check} play="off" />, expired: <DrawnIcon icon={hourglass} dashed />, used: <DrawnIcon icon={link} dashed /> };
  return (
    <div className="outcome" data-end={end}>
      <span className="outcome__icon">{icon[end]}</span>
      <h1 ref={heading} tabIndex={-1}>
        {t(`join.${end}`)}
      </h1>
      <p className="ownText">{end === "sent" ? (own("sent") ?? t(invite?.discord === null ? "join.sentLinkHint" : "join.sentHint", { server: invite?.server })) : t(end === "joined" ? "join.joinedHint" : "join.again")}</p>
    </div>
  );
}

type Props = {
  invite: OpenInvite;
  /** How long the link still works, in ms. */
  left: number;
  onSend: (name: string, note: string) => ReturnType<Api["requestJoin"]>;
  onEnd: (end: JoinEnd) => void;
  /** Shown inside the settings, which are a form already: no form of its own, and it takes no focus. */
  preview?: boolean;
};

export default function JoinForm({ invite, left, onSend, onEnd, preview }: Props) {
  const { t } = useTranslation();
  const own = useOwnText(invite);
  const { server, accent, discord, direct, page } = invite;
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);

  // While it sends, the answer decides.
  useEffect(() => {
    if (left <= 0 && !busy) onEnd("expired");
  }, [left, busy, onEnd]);

  const send = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const player = name.trim();
    const input = event.currentTarget.elements.namedItem("player");
    const refuse = (message: string) => {
      setError(message);
      if (input instanceof HTMLElement) input.focus();
    };
    if (!isPlayerName(player)) return refuse(t("players.nameError"));
    setBusy(true);
    setFailed(false);
    setFull(false);
    try {
      const answer = await onSend(player, note.trim());
      if (typeof answer === "object") return onEnd(direct ? "joined" : "sent");
      if (answer === "later") setFull(true);
      else if (answer === "listed" || answer === "refused") refuse(answer === "listed" ? t("players.already", { name: player }) : t("join.refused"));
      else return onEnd(answer);
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  const seconds = Math.ceil(left / 1000);
  const fields = (
    <>
      {(failed || full) && <Alert tone="danger">{t(full ? "join.later" : "login.failed")}</Alert>}
      <Field label={t("players.addLabel")} hint={error ? undefined : t("join.nameHint")} error={error || undefined}>
        <Input
          name="player"
          autoFocus={!preview}
          value={name}
          maxLength={16}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
        />
      </Field>
      {page.askNote && !direct && (
        <Field label={own("question") ?? t("join.note")} hint={own("question") ? t("joinPage.optional") : t("join.noteHint")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE} minRows={3} maxRows={6} remainingLabel={(count) => t("join.remaining", { count })} />
        </Field>
      )}
      <Button type={preview ? "button" : "submit"} tone="solid" size="lg" fullWidth status={busy ? "loading" : "idle"}>
        {own("button") ?? t(direct ? "join.enter" : "join.send")}
      </Button>
    </>
  );
  return (
    <>
      <div className="joinHead">
        <ServerTile server={{ name: server, accent }} size="lg" />
        <h1>{own("heading") ?? t("join.title", { server })}</h1>
        <p className="ownText">{own("intro") ?? (discord === null ? t("join.hintLink") : t("join.hint", { discord }))}</p>
      </div>
      {preview ? <div className="stack">{fields}</div> : <form className="stack" onSubmit={send} noValidate>{fields}</form>}
      {left <= COUNTED && (
        <p className="meta" role="timer">
          {t("join.left", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}
        </p>
      )}
    </>
  );
}
