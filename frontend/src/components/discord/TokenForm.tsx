import { useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../../actions";
import { api } from "../../api";
import { isBotToken } from "../../api/discord";
import { tokenProblem } from "../../problem";
import { useRunning } from "../../store";
import Button from "../beyond/primitives/button";
import { backTo } from "./backTo";
import TokenField from "./TokenField";

/** What it is about, for useRunning: only one thing at a time happens to the token. */
export const TOKEN = "discord/token";

/** The bot's first token, or with onDone a new one in its place. */
export default function TokenForm({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState("");
  const [checked, setChecked] = useState(false);
  const busy = useRunning()(TOKEN) !== undefined;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    const wanted = token.trim();
    setChecked(!isBotToken(wanted));
    if (!isBotToken(wanted)) return field.current?.focus();
    const saved = await run(TOKEN, "save", () => api.setDiscordToken(wanted), {
      done: t("discord.saved"),
      failed: (error) => tokenProblem(error, t("discord.saveFailed")),
      question: { title: t("discord.replaceTitle"), description: t("discord.replaceHint"), confirmLabel: t("discord.replace"), back: backTo(field.current) },
    });
    if (!saved) return;
    // Without live data the page can stay as it is for a while.
    setToken("");
    onDone?.();
  };

  return (
    <form className="stack tokenForm" onSubmit={save} noValidate>
      <TokenField ref={field} autoFocus={Boolean(onDone)} value={token} onChange={setToken} checked={checked} missing={t("discord.tokenMissing")} hint={onDone && t("setup.tokenHint")} />
      <div className="tokenForm__actions">
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"}>
          {t("discord.save")}
        </Button>
        {onDone && (
          <Button tone="secondary" disabled={busy} onClick={() => onDone()}>
            {t("power.cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}
