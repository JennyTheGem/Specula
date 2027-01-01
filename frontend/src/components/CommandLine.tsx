import { useCallback, useRef, useState, type KeyboardEvent, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, ApiError, type Server } from "../api";
import { dangerOf } from "../dangerousCommand";
import { asTyped, lineProblem, MAX_LINE, tidyCommand } from "../savedCommands";
import { useRunning } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { chevronRight, plus } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import { confirm } from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import { CommandsDialog, SavedRow, type CommandsView } from "./SavedCommands";

/** Letters of a command in the question. */
const SHOWN = 60;

/** Why it has no answer. Everything else was not sent, and there is nothing to do about it. */
const PROBLEMS = new Map<unknown, "off" | "starting" | "noLine" | "full" | "wait" | "late" | "lost">([
  ["notRunning", "off"],
  ["starting", "starting"],
  ["noLine", "noLine"],
  ["full", "full"],
  ["wait", "wait"],
  ["noAnswer", "late"],
  ["late", "late"],
  ["mayHaveRun", "lost"],
  ["unreachable", "lost"],
  ["broken", "lost"],
]);

export default function CommandLine({ server }: { server: Server }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const past = useRef<string[]>([]);
  const at = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const off = server.state !== "online";
  const tooLong = lineProblem(tidyCommand(text)) === "long";
  const typed = `${server.id}/command`;
  const sending = useRunning()(typed) !== undefined;
  // For one server: another one's page starts closed.
  const [dialog, setDialog] = useState<{ on: string; open: boolean; view: CommandsView }>({ on: "", open: false, view: { at: "list" } });

  const open = (view: CommandsView, from = document.activeElement as HTMLElement | null) => {
    if (!(dialog.open && dialog.on === server.id)) opener.current = from;
    setDialog({ on: server.id, open: true, view });
  };

  /** Asks before what is hard to take back. All others do not wait. */
  const ifSure = async (command: string, then: () => unknown) => {
    const danger = dangerOf(command);
    const line = asTyped(command);
    const yes = !danger || (await confirm({
      title: t("console.sure", { name: server.name, command: line.length > SHOWN ? `${line.slice(0, SHOWN)}...` : line }),
      description: t(`console.danger.${danger}`),
      confirmLabel: t("console.sureSend"),
      cancelLabel: t("power.cancel"),
      destructive: true,
    }));
    if (yes) await then();
  };

  const failed = (error: unknown) => {
    const code = error instanceof ApiError && error.code;
    const problem = PROBLEMS.get(code);
    return code === "busy" ? t("servers.removeBusy", { name: server.name }) : problem ? t(`console.problem.${problem}`, { name: server.name }) : t("console.failed");
  };

  /** A typed command and a saved one take the same way. False when it was not sent. */
  const give = (command: string, key: string) => {
    if (past.current.at(-1) !== command) past.current = [...past.current.slice(-49), command];
    at.current = past.current.length;
    return run(key, "send", () => api.command(server.id, command), { failed });
  };

  const send = async (event: SubmitEvent) => {
    event.preventDefault();
    const command = tidyCommand(text);
    if (!command || off || sending || tooLong) return;
    await ifSure(command, async () => {
      setText("");
      // Gives the command back, unless something new was typed meanwhile.
      if (!(await give(command, typed))) setText((now) => now || asTyped(command));
    });
  };

  const recall = (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (off || !step || !past.current.length) return;
    event.preventDefault();
    at.current = Math.min(past.current.length, Math.max(0, at.current + step));
    setText(asTyped(past.current[at.current] ?? ""));
  };

  const lost = useCallback(() => {
    if (document.activeElement === document.body) input.current?.focus();
  }, []);

  return (
    <>
      <SavedRow server={server} off={off} run={(command, key) => void (off || ifSure(command, () => give(command, key)))} keyOf={(id) => `${typed}:${id}`} open={open} lost={lost} />
      <form className="inlineForm commandLine" onSubmit={send}>
        <Field label={t("console.command")} error={tooLong ? t("commands.problem.long") : undefined}>
          <Input
            ref={input}
            icon={<DrawnIcon icon={chevronRight} dashed={off} play="off" size="1em" />}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={recall}
            placeholder={t(off ? "console.stopped" : "console.placeholder")}
            // Not disabled: a typed stop would lose focus.
            readOnly={off}
            maxLength={MAX_LINE}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </Field>
        {!server.commands.length && <Button shape="square" tone="ghost" icon={<DrawnIcon icon={plus} />} label={t("commands.first")} onClick={() => open({ at: "form", draft: text.trim() })} />}
        <Button type="submit" tone="secondary" status={sending ? "loading" : "idle"} disabled={!sending && (off || tooLong || !tidyCommand(text))} focusableWhenDisabled>
          {t("console.send")}
        </Button>
      </form>
      {/* Beside the form: a portal's submit would still bubble into it. */}
      <CommandsDialog
        server={server}
        open={dialog.open && dialog.on === server.id}
        view={dialog.view}
        show={open}
        close={() => setDialog((now) => ({ ...now, open: false }))}
        restoreFocus={() => (opener.current?.isConnected && opener.current !== document.body ? opener.current : input.current)}
      />
    </>
  );
}
