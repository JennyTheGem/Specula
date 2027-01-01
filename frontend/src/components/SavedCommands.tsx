import { useEffect, useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { instant } from "../actions";
import { api, ApiError, type SavedCommand, type Server } from "../api";
import { asTyped, commandProblem, MAX_COMMANDS, MAX_LINE, MAX_NAME, tidyCommand, unturned, type CommandProblem, type CommandValues } from "../savedCommands";
import { useRunning } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { edit, play, plus, trash } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import Dialog, { confirm } from "./beyond/primitives/dialog";
import type { MenuEntry } from "./beyond/primitives/dropdownMenu";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import ListRow from "./beyond/primitives/listRow";
import "./savedCommands.css";

/** The list of all, or the form for one. fromList: the form goes back there. */
export type CommandsView = { at: "list" } | { at: "form"; command?: SavedCommand; draft?: string; fromList?: boolean };

let nextNew = 0;
/** It is still on its way, so nobody can change it by its id. */
const isNew = ({ id }: SavedCommand) => id.startsWith("new:");
const sameName = (a: SavedCommand, b: SavedCommand) => a.name.toLowerCase() === b.name.toLowerCase();
/** What the form could not know: someone else was faster. */
const FASTER = new Map<unknown, CommandProblem>([
  ["taken", "taken"],
  ["full", "full"],
  ["unknown", "gone"],
]);
const faster = (error: unknown) => FASTER.get(error instanceof ApiError && error.code);
/** One for all of a server: a name that one change frees can be taken by the next, so they go out in order. */
const KEY = "commands";

function useSave(serverId: string) {
  const { t } = useTranslation();
  return (values: CommandValues) => {
    const { id } = values;
    const saved = { id: id ?? `new:${++nextNew}`, name: values.name.trim(), command: tidyCommand(values.command) };
    void instant(serverId, {
      key: KEY,
      apply({ commands }) {
        const old = commands.find((one) => (id === undefined ? sameName(one, saved) : one.id === id));
        if (old?.name === saved.name && old.command === saved.command) return null;
        // Someone else took the name or removed the command. It is not saved then, and the answer says so.
        if (id === undefined ? old : !old) return {};
        return { commands: old ? commands.map((one) => (one === old ? saved : one)) : [...commands, saved] };
      },
      send: () => api.saveCommand(serverId, values),
      done: t("commands.saved", { name: saved.name }),
      failed(error) {
        const problem = faster(error);
        return t("commands.notSaved", { name: saved.name }) + (problem ? `. ${t(`commands.problem.${problem}`, { count: MAX_COMMANDS })}` : "");
      },
      hopeless: (error) => faster(error) !== undefined,
      about: `${KEY}:${saved.name}`,
    });
  };
}

/** What each one is called in a list: its id, but a new one that got its real id stays the same element and keeps the focus. */
function useKeys(commands: SavedCommand[]) {
  const [last, setLast] = useState(() => ({ commands, keys: new Map(commands.map(({ id }) => [id, id])) }));
  if (last.commands === commands) return last.keys;
  const keys = new Map(
    commands.map((one) => {
      const before = last.keys.has(one.id) ? one : last.commands.find((old) => isNew(old) && sameName(old, one));
      return [one.id, last.keys.get(before?.id ?? "") ?? one.id];
    }),
  );
  setLast({ commands, keys });
  return keys;
}

function useRemove(serverId: string) {
  const { t } = useTranslation();
  /** then: once it left. */
  return async ({ id, name }: SavedCommand, then: () => void) => {
    const yes = await confirm({ title: t("commands.removeTitle", { name }), description: t("commands.removeHint"), confirmLabel: t("commands.remove"), cancelLabel: t("power.cancel"), destructive: true });
    if (!yes) return;
    void instant(serverId, {
      key: KEY,
      apply: ({ commands }) => (commands.some((one) => one.id === id) ? { commands: commands.filter((one) => one.id !== id) } : null),
      send: () => api.removeCommand(serverId, id),
      done: t("commands.removed", { name }),
      failed: t("commands.notRemoved", { name }),
      about: `${KEY}:${name}`,
    });
    requestAnimationFrame(then);
  };
}

type RowProps = {
  server: Server;
  off: boolean;
  run: (command: string, key: string) => void;
  /** For run: which button it was. */
  keyOf: (id: string) => string;
  /** from gets the focus back. Left out: what has it now. */
  open: (view: CommandsView, from?: HTMLElement | null) => void;
  /** Where the focus goes when the button that had it is gone. */
  lost: () => void;
};

/** A button for each saved command. Nothing at all while there is none. */
export function SavedRow({ server, off, run, keyOf, open, lost }: RowProps) {
  const { t } = useTranslation();
  const remove = useRemove(server.id);
  const running = useRunning();
  const keys = useKeys(server.commands);
  const held = useRef<Element | null>(null);

  // A button can leave on its own with the focus on it: someone else removed it, or it was not saved.
  useLayoutEffect(() => {
    if (held.current?.isConnected !== false) return;
    held.current = null;
    lost();
  }, [server.commands, lost]);

  if (!server.commands.length) return null;

  const runKey = ({ id }: SavedCommand) => keyOf(keys.get(id) ?? id);
  const isRunning = (saved: SavedCommand) => running(runKey(saved)) !== undefined;
  const menu = (saved: SavedCommand) => (target: Element): MenuEntry[] => [
    { id: "run", label: t("commands.run"), icon: <DrawnIcon icon={play} dashed={off || isRunning(saved)} />, disabled: off || isRunning(saved), onSelect: () => run(saved.command, runKey(saved)) },
    { id: "edit", label: t("commands.edit"), icon: <DrawnIcon icon={edit} dashed={isNew(saved)} />, disabled: isNew(saved), onSelect: () => open({ at: "form", command: saved }, target.closest("button")) },
    {
      id: "remove",
      label: t("commands.remove"),
      icon: <DrawnIcon icon={trash} dashed={isNew(saved)} />,
      tone: "danger",
      disabled: isNew(saved),
      onSelect: () => void remove(saved, lost),
    },
  ];

  return (
    <div
      className="savedCommands"
      role="group"
      aria-label={t("commands.title")}
      onFocus={({ currentTarget, target }) => {
        // Its menus are not inside it.
        if (currentTarget.contains(target)) held.current = target;
      }}
      onBlur={() => {
        held.current = null;
      }}
    >
      {server.commands.map((saved) => (
        <ContextMenu key={keys.get(saved.id)} items={menu(saved)} label={saved.name}>
          <span>
            <Button size="sm" tone="secondary" tooltip={asTyped(saved.command)} status={isRunning(saved) ? "loading" : "idle"} disabled={off && !isRunning(saved)} focusableWhenDisabled onClick={() => run(saved.command, runKey(saved))}>
              {saved.name}
            </Button>
          </span>
        </ContextMenu>
      ))}
      <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={edit} />} label={t("commands.manage")} onClick={() => open({ at: "list" })} />
    </div>
  );
}

function List({ server, open, close }: { server: Server; open: (view: CommandsView) => void; close: () => void }) {
  const { t } = useTranslation();
  const remove = useRemove(server.id);
  const keys = useKeys(server.commands);
  const add = useRef<HTMLButtonElement>(null);
  const all = useRef<HTMLDivElement>(null);
  const full = server.commands.length >= MAX_COMMANDS;
  // The first one, so a long list does not open at its end.
  useEffect(() => all.current?.querySelector("button")?.focus(), []);

  return (
    <div ref={all} className="stack">
      {server.commands.length ? (
        <ListRow.Group className="savedList">
          {server.commands.map((saved) => (
            <ListRow
              key={keys.get(saved.id)}
              title={saved.name}
              description={<code className="selectable">{asTyped(saved.command)}</code>}
              showActions="always"
              actionsLabel={saved.name}
              actions={
                <>
                  <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={edit} dashed={isNew(saved)} />} label={t(isNew(saved) ? "commands.saving" : "commands.editName", { name: saved.name })} disabled={isNew(saved)} focusableWhenDisabled onClick={() => open({ at: "form", command: saved, fromList: true })} />
                  <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} dashed={isNew(saved)} />} label={t(isNew(saved) ? "commands.saving" : "commands.removeName", { name: saved.name })} disabled={isNew(saved)} focusableWhenDisabled onClick={() => void remove(saved, () => add.current?.focus())} />
                </>
              }
            />
          ))}
        </ListRow.Group>
      ) : (
        <p>{t("commands.none")}</p>
      )}
      {full && <p className="meta">{t("commands.full", { count: MAX_COMMANDS })}</p>}
      <Dialog.Actions>
        <Button ref={add} tone="secondary" icon={<DrawnIcon icon={plus} dashed={full} />} disabled={full} focusableWhenDisabled onClick={() => open({ at: "form", fromList: true })}>
          {t("commands.add")}
        </Button>
        <Button tone="primary" onClick={close}>
          {t("commands.done")}
        </Button>
      </Dialog.Actions>
    </div>
  );
}

type FormProps = { server: Server; view: Extract<CommandsView, { at: "form" }>; back: () => void };

function Form({ server, view, back }: FormProps) {
  const { t } = useTranslation();
  const save = useSave(server.id);
  const [name, setName] = useState(view.command?.name ?? "");
  const [command, setCommand] = useState(view.command ? asTyped(view.command.command) : (view.draft ?? ""));
  const [problem, setProblem] = useState<CommandProblem | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const error = (...kinds: CommandProblem[]) => (problem && kinds.includes(problem) ? t(`commands.problem.${problem}`, { count: MAX_COMMANDS }) : undefined);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const values = { id: view.command?.id, name, command };
    const found = commandProblem(server.commands, values);
    setProblem(found);
    if (found) return;
    save(values);
    back();
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Field label={t("commands.name")} error={error("name", "taken", "full", "gone")}>
        <Input
          ref={first}
          value={name}
          maxLength={MAX_NAME}
          autoComplete="off"
          onChange={(e) => {
            // A copied name can bring them along, and nobody sees them in the field.
            setName(unturned(e.target.value));
            setProblem(null);
          }}
          // A held Enter that opened the form must not send it too.
          onKeyDown={(e) => e.key === "Enter" && e.repeat && e.preventDefault()}
        />
      </Field>
      <Field label={t("commands.command")} hint={t("commands.commandHint")} error={error("command", "long")}>
        <Input
          className="savedCommand__line"
          value={command}
          maxLength={MAX_LINE}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => {
            setCommand(e.target.value);
            setProblem(null);
          }}
        />
      </Field>
      <Dialog.Actions>
        <Button tone="secondary" onClick={back}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="primary">
          {t("commands.save")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

type DialogProps = {
  server: Server;
  open: boolean;
  view: CommandsView;
  show: (view: CommandsView) => void;
  close: () => void;
  restoreFocus: () => HTMLElement | null | undefined;
};

export function CommandsDialog({ server, open, view, show, close, restoreFocus }: DialogProps) {
  const { t } = useTranslation();
  const back = () => (view.at === "form" && view.fromList ? show({ at: "list" }) : close());
  const title = view.at === "list" ? t("commands.title") : t(view.command ? "commands.editTitle" : "commands.addTitle");

  return (
    <Dialog open={open} onClose={close} title={title} description={view.at === "list" ? t("commands.shared") : undefined} restoreFocus={restoreFocus}>
      {view.at === "list" ? <List server={server} open={show} close={close} /> : <Form key={view.command?.id} server={server} view={view} back={back} />}
    </Dialog>
  );
}
