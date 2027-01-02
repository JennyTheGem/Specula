import { useCallback, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, ApiError, type Server } from "../api";
import { dangerOf } from "../dangerousCommand";
import { nameHints, nameId } from "../nameHints";
import { asTyped, lineProblem, MAX_LINE, tidyCommand } from "../savedCommands";
import { useRunning } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { chevronRight, plus } from "./beyond/icons/plain";
import { nextRow } from "./beyond/keys/listKeys";
import Button from "./beyond/primitives/button";
import { confirm } from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import { composing } from "./beyond/utils";
import NameList from "./NameList";
import { CommandsDialog, SavedRow, type CommandsView } from "./SavedCommands";

/** Letters of a command in the question. */
const SHOWN = 60;

/** Typed or deleted, also with an IME. Not pasted, dropped or undone. */
const TYPED = /^(insert(Composition)?Text|delete(?!By))/;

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

  // The open list of names: where the cursor was and which name is highlighted.
  const [pick, setPick] = useState<{ cursor: number; name: string; keyed: boolean } | null>(null);
  const listId = useId();
  const hints = pick && !off ? nameHints(text, pick.cursor, server, pick.name) : null;
  // Live data took the highlighted name, or the last one: then the list waits for the next letter.
  if (pick && !hints?.names.includes(pick.name)) setPick(hints && { ...pick, name: hints.names[0], keyed: true });

  const type = ({ target, nativeEvent }: ChangeEvent<HTMLInputElement>) => {
    const cursor = target.selectionStart ?? target.value.length;
    const found = TYPED.test((nativeEvent as InputEvent).inputType ?? "") ? nameHints(target.value, cursor, server) : null;
    setText(target.value);
    setPick(found && { cursor, name: found.names[0], keyed: true });
  };

  const take = (name: string) => {
    if (!hints) return;
    flushSync(() => {
      setText(text.slice(0, hints.from) + name + text.slice(hints.to));
      setPick(null);
    });
    const end = hints.from + name.length;
    input.current?.setSelectionRange(end, end);
  };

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
    setPick(null);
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

  const press = (event: KeyboardEvent) => {
    if (composing(event)) return;
    if (!pick || !hints) return recall(event);
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const rows = hints.names.map((label) => ({ label }));
      setPick({ ...pick, name: hints.names[nextRow(rows, hints.names.indexOf(pick.name), event.key)], keyed: true });
    } else if (event.key === "Tab" && !event.shiftKey) take(pick.name);
    else if (event.key === "Escape") setPick(null);
    else return;
    event.preventDefault();
    event.stopPropagation();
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
            onChange={type}
            onKeyDown={press}
            onBlur={() => setPick(null)}
            // The cursor went elsewhere.
            onSelect={({ currentTarget: { selectionStart, selectionEnd } }) => pick && (selectionStart !== pick.cursor || selectionEnd !== pick.cursor) && setPick(null)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={hints !== null}
            aria-controls={hints ? listId : undefined}
            aria-activedescendant={pick && hints ? nameId(listId, pick.name) : undefined}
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
      <NameList
        id={listId}
        input={input}
        text={text}
        typed={hints ? hints.to - hints.from : 0}
        names={hints?.names ?? []}
        active={pick?.name}
        keyed={pick?.keyed ?? false}
        hover={(name) => setPick((now) => (now && now.name !== name ? { ...now, name, keyed: false } : now))}
        take={take}
        close={() => setPick(null)}
      />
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
