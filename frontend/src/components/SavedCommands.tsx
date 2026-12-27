import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type SavedCommand, type Server } from "../api";
import { asTyped, commandProblem, MAX_COMMANDS, MAX_LINE, MAX_NAME, type CommandProblem } from "../savedCommands";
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

function useRemove(serverId: string) {
  const { t } = useTranslation();
  return async ({ id, name }: SavedCommand) => {
    const yes = await confirm({ title: t("commands.removeTitle", { name }), description: t("commands.removeHint"), confirmLabel: t("commands.remove"), cancelLabel: t("power.cancel"), destructive: true });
    return yes && attempt(() => api.removeCommand(serverId, id), { done: t("commands.removed", { name }), failed: t("commands.failed") });
  };
}

type RowProps = {
  server: Server;
  off: boolean;
  run: (command: string) => void;
  /** from gets the focus back. Left out: what has it now. */
  open: (view: CommandsView, from?: HTMLElement | null) => void;
  /** Where the focus goes when the button that had it is gone. */
  lost: () => void;
};

/** A button for each saved command. Nothing at all while there is none. */
export function SavedRow({ server, off, run, open, lost }: RowProps) {
  const { t } = useTranslation();
  const remove = useRemove(server.id);
  if (!server.commands.length) return null;

  const menu = (saved: SavedCommand) => (target: Element): MenuEntry[] => [
    { id: "run", label: t("commands.run"), icon: <DrawnIcon icon={play} dashed={off} />, disabled: off, onSelect: () => run(saved.command) },
    { id: "edit", label: t("commands.edit"), icon: <DrawnIcon icon={edit} />, onSelect: () => open({ at: "form", command: saved }, target.closest("button")) },
    {
      id: "remove",
      label: t("commands.remove"),
      icon: <DrawnIcon icon={trash} />,
      tone: "danger",
      onSelect: () => void remove(saved).then((gone) => gone && requestAnimationFrame(lost)),
    },
  ];

  return (
    <div className="savedCommands" role="group" aria-label={t("commands.title")}>
      {server.commands.map((saved) => (
        <ContextMenu key={saved.id} items={menu(saved)} label={saved.name}>
          <span>
            <Button size="sm" tone="secondary" tooltip={asTyped(saved.command)} disabled={off} focusableWhenDisabled onClick={() => run(saved.command)}>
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
  const add = useRef<HTMLButtonElement>(null);
  const full = server.commands.length >= MAX_COMMANDS;
  useEffect(() => add.current?.focus(), []);

  return (
    <div className="stack">
      {server.commands.length ? (
        <ListRow.Group className="savedList">
          {server.commands.map((saved) => (
            <ListRow
              key={saved.id}
              title={saved.name}
              description={<code className="selectable">{asTyped(saved.command)}</code>}
              showActions="always"
              actionsLabel={saved.name}
              actions={
                <>
                  <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={edit} />} label={t("commands.editName", { name: saved.name })} onClick={() => open({ at: "form", command: saved, fromList: true })} />
                  <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("commands.removeName", { name: saved.name })} onClick={() => void remove(saved).then((gone) => gone && requestAnimationFrame(() => add.current?.focus()))} />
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

type FormProps = { server: Server; view: Extract<CommandsView, { at: "form" }>; back: () => void; busy: boolean; onBusy: (busy: boolean) => void };

function Form({ server, view, back, busy, onBusy }: FormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(view.command?.name ?? "");
  const [command, setCommand] = useState(view.command ? asTyped(view.command.command) : (view.draft ?? ""));
  const [problem, setProblem] = useState<CommandProblem | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const error = (...kinds: CommandProblem[]) => (problem && kinds.includes(problem) ? t(`commands.problem.${problem}`, { count: MAX_COMMANDS }) : undefined);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    const values = { id: view.command?.id, name, command };
    const found = commandProblem(server.commands, values);
    setProblem(found);
    if (found) return;
    onBusy(true);
    const saved = await attempt(() => api.saveCommand(server.id, values), { done: t("commands.saved", { name: name.trim() }), failed: t("commands.failed") });
    onBusy(false);
    if (saved) back();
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
            setName(e.target.value);
            setProblem(null);
          }}
          // A held Enter that opened the form must not send it too.
          onKeyDown={(e) => e.key === "Enter" && e.repeat && e.preventDefault()}
        />
      </Field>
      <Field label={t("commands.command")} hint={t("commands.commandHint")} error={error("command")}>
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
        <Button tone="secondary" disabled={busy} onClick={back}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"}>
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
  const [busy, setBusy] = useState(false);
  const back = () => (view.at === "form" && view.fromList ? show({ at: "list" }) : close());
  const title = view.at === "list" ? t("commands.title") : t(view.command ? "commands.editTitle" : "commands.addTitle");

  return (
    <Dialog open={open} onClose={close} dismissible={!busy} title={title} description={view.at === "list" ? t("commands.shared") : undefined} restoreFocus={restoreFocus}>
      {view.at === "list" ? <List server={server} open={show} close={close} /> : <Form key={view.command?.id} server={server} view={view} back={back} busy={busy} onBusy={setBusy} />}
    </Dialog>
  );
}
