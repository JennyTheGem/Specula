import { useRef, useState, type KeyboardEvent, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type Server } from "../api";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { chevronRight } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Input from "./beyond/primitives/input";

export default function CommandLine({ server }: { server: Server }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const past = useRef<string[]>([]);
  const at = useRef(0);
  const off = server.state !== "online";

  const send = async (event: SubmitEvent) => {
    event.preventDefault();
    const command = text.trim().replace(/^\//, "");
    if (!command || off) return;
    if (past.current.at(-1) !== command) past.current = [...past.current.slice(-49), command];
    at.current = past.current.length;
    setText("");
    const sent = await attempt(() => api.command(server.id, command), { failed: t("console.failed") });
    // Gives the command back, unless something new was typed meanwhile.
    if (!sent) setText((now) => now || command);
  };

  const recall = (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (off || !step || !past.current.length) return;
    event.preventDefault();
    at.current = Math.min(past.current.length, Math.max(0, at.current + step));
    setText(past.current[at.current] ?? "");
  };

  return (
    <form className="inlineForm commandLine" onSubmit={send}>
      <Input
        label={t("console.command")}
        icon={<DrawnIcon icon={chevronRight} dashed={off} play="off" size="1em" />}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={recall}
        placeholder={t(off ? "console.stopped" : "console.placeholder")}
        // Not disabled: a typed stop would lose focus.
        readOnly={off}
        maxLength={1000}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
      />
      <Button type="submit" tone="secondary" disabled={off || !text.trim()} focusableWhenDisabled>
        {t("console.send")}
      </Button>
    </form>
  );
}
