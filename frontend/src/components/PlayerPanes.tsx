import { Fragment, useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { attempt, attemptInRow, copy, holdFocus } from "../actions";
import { api, type JoinRequest, type Server } from "../api";
import { isPlayerName } from "../playerName";
import { useCan } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { block, check, close, copy as copyIcon, undo, userAdd, userRemove } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import { confirm, prompt } from "./beyond/primitives/dialog";
import type { MenuEntry } from "./beyond/primitives/dropdownMenu";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import ListRow from "./beyond/primitives/listRow";
import Popover from "./beyond/primitives/popover";
import RelativeTime from "./beyond/primitives/relativeTime";
import { toast } from "./beyond/primitives/toast";
import Pane from "./Pane";
import PlayerFace from "./PlayerFace";

type Row = { name: string; description?: ReactNode; actions?: ReactNode; menu?: (row: Element) => MenuEntry[]; id?: string };

function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (rows.length === 0) return <p className="pane__empty">{empty}</p>;
  return (
    <ListRow.Group>
      {rows.map(({ id, name, description, actions, menu }) => {
        const key = id ?? name;
        const row = <ListRow className="playerRow" title={name} description={description} leading={<PlayerFace name={name} src={api.face(name)} />} showActions="always" actionsLabel={name} actions={actions} />;
        return menu ? <ContextMenu key={key} items={menu} label={name}>{row}</ContextMenu> : <Fragment key={key}>{row}</Fragment>;
      })}
    </ListRow.Group>
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** What can be done with a player. Every list opens the same menu. */
function usePlayer({ id, state, online, whitelist, banned, discordNames }: Server) {
  const { t } = useTranslation();
  const allowed = useCan(id)("players");

  const kick = async (from: Element, name: string) => {
    const reason = await prompt({
      title: t("players.kickTitle", { name }),
      description: t("players.kickHint"),
      label: t("players.reason"),
      submitLabel: t("players.kick"),
      cancelLabel: t("power.cancel"),
      required: false,
      inputProps: { maxLength: 200 },
    });
    if (reason !== null) await attemptInRow(from, () => api.kick(id, name, reason.trim()), { done: t("players.kicked", { name }) });
  };

  const ban = async (from: Element, name: string) => {
    const sure = await confirm({
      title: t("players.banTitle", { name }),
      description: t("players.banHint", { name }),
      confirmLabel: t("players.ban"),
      cancelLabel: t("power.cancel"),
      destructive: true,
    });
    if (sure) await attemptInRow(from, () => api.ban(id, name), { done: t("players.bannedDone", { name }) });
  };

  const unban = (from: Element, name: string) => attemptInRow(from, () => api.unban(id, name), { done: t("players.unbanned", { name }) });

  const remove = async (from: Element, name: string) => {
    if (!(await attemptInRow(from, () => api.disallow(id, name)))) return;
    toast.success(t("players.removed", { name }), { actionLabel: t("players.undo"), action: () => void attempt(() => api.allow(id, name)) });
  };

  const menu = (name: string) => (row: Element): MenuEntry[] => {
    const off = state !== "online" || !online.some((p) => same(p.name, name));
    const out = banned.some((other) => same(other, name));
    // Unknown for a player who was added by hand.
    const discord = discordNames.find((d) => same(d.player, name))?.discord;
    return [
      { id: "copy", label: t("menu.copyName"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(name) },
      { id: "discord", label: t("menu.copyDiscord"), icon: <DrawnIcon icon={copyIcon} dashed={!discord} />, disabled: !discord, onSelect: () => discord && copy(discord) },
      whitelist.some((other) => same(other, name))
        ? { id: "remove", label: t("menu.disallow"), icon: <DrawnIcon icon={close} />, onSelect: () => void remove(row, name) }
        : { id: "allow", label: t("menu.allow"), icon: <DrawnIcon icon={userAdd} dashed={out} />, disabled: out, onSelect: () => void attempt(() => api.allow(id, name), { done: t("players.added", { name }) }) },
      { type: "divider", id: "out" },
      { id: "kick", label: t("players.kick"), icon: <DrawnIcon icon={userRemove} dashed={off} />, disabled: off, onSelect: () => void kick(row, name) },
      out
        ? { id: "unban", label: t("players.unban"), icon: <DrawnIcon icon={undo} />, onSelect: () => void unban(row, name) }
        : { id: "ban", label: t("players.ban"), icon: <DrawnIcon icon={block} />, tone: "danger", onSelect: () => void ban(row, name) },
    ];
  };

  return { allowed, kick, ban, unban, remove, menu };
}

/** One line in the row, all of it on a click. */
function RequestNote({ name, note }: { name: string; note: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const line = useRef<HTMLButtonElement>(null);

  // Someone else can answer the request while the note is open.
  useEffect(() => {
    const button = line.current;
    if (!open || !button) return;
    const refocus = holdFocus(button);
    return () => void requestAnimationFrame(() => button.isConnected || refocus());
  }, [open]);

  return (
    <Popover side="bottom" align="start" open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button ref={line} type="button" className="requestNote">
          <span>{note}</span>
        </button>
      </Popover.Trigger>
      <Popover.Content title={t("players.noteFrom", { name })}>
        <p className="requestNote__all">{note}</p>
      </Popover.Content>
    </Popover>
  );
}

export function RequestsPane({ server: { id, requests } }: { server: Server }) {
  const { t } = useTranslation();
  const answer = ({ id: request, name }: JoinRequest, accept: boolean) => (from: Element) =>
    void attemptInRow(from, () => api.answerRequest(id, request, accept), { done: t(accept ? "players.accepted" : "players.declined", { name }) });

  return (
    <Pane
      className="pane--requests"
      title={t("players.requests")}
      note={t("players.waiting", { count: requests.length })}
      list={
        <Rows
          empty={t("players.noRequests")}
          rows={requests.map((request) => ({
            id: request.id,
            name: request.name,
            description: (
              <>
                @{request.discord}, <RelativeTime date={request.at} />
                {request.note && <RequestNote name={request.name} note={request.note} />}
              </>
            ),
            actions: (
              <>
                <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={close} />} label={t("players.declineName", { name: request.name })} onClick={(event) => answer(request, false)(event.currentTarget)} />
                <Button shape="square" size="sm" tone="primary" icon={<DrawnIcon icon={check} />} label={t("players.acceptName", { name: request.name })} onClick={(event) => answer(request, true)(event.currentTarget)} />
              </>
            ),
            menu: (row) => [
              { id: "accept", label: t("menu.accept"), icon: <DrawnIcon icon={check} />, onSelect: () => answer(request, true)(row) },
              { id: "decline", label: t("menu.decline"), icon: <DrawnIcon icon={close} />, onSelect: () => answer(request, false)(row) },
              { type: "divider", id: "copies" },
              { id: "copy", label: t("menu.copyName"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(request.name) },
              { id: "discord", label: t("menu.copyDiscord"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(request.discord) },
            ],
          }))}
        />
      }
    />
  );
}

export function OnlinePane({ server }: { server: Server }) {
  const { state, online, maxPlayers } = server;
  const { t } = useTranslation();
  const { allowed, kick, ban, menu } = usePlayer(server);
  // While it stops the players are still listed, but nothing reaches them.
  const off = state !== "online";

  return (
    <Pane
      title={t("players.online")}
      note={t("servers.players", { online: online.length, max: maxPlayers })}
      list={
        <Rows
          empty={t("players.noneOnline")}
          rows={online.map(({ name, joinedAt }) => ({
            name,
            menu: allowed ? menu(name) : undefined,
            description: <RelativeTime date={joinedAt} />,
            actions: allowed && (
              <>
                <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={userRemove} dashed={off} />} label={t("players.kickName", { name })} disabled={off} focusableWhenDisabled onClick={(event) => void kick(event.currentTarget, name)} />
                <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={block} dashed={off} />} label={t("players.banName", { name })} disabled={off} focusableWhenDisabled onClick={(event) => void ban(event.currentTarget, name)} />
              </>
            ),
          }))}
        />
      }
    />
  );
}

function AddPlayer({ server }: { server: Server }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    const player = name.trim();
    if (!isPlayerName(player)) return setError(t("players.nameError"));
    if (server.whitelist.some((other) => same(other, player))) return setError(t("players.already", { name: player }));
    if (await attempt(() => api.allow(server.id, player), { done: t("players.added", { name: player }) })) setName((now) => (now.trim() === player ? "" : now));
  };

  return (
    <form className="inlineForm addPlayer" onSubmit={add} noValidate>
      <Field label={t("players.addLabel")} error={error || undefined}>
        <Input
          value={name}
          placeholder={t("players.addLabel")}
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
      <Button type="submit" tone="secondary">
        {t("players.add")}
      </Button>
    </form>
  );
}

export function WhitelistPane({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { whitelist } = server;
  const { remove, menu } = usePlayer(server);

  return (
    <Pane
      title={t("players.whitelist")}
      note={t("players.count", { count: whitelist.length })}
      list={
        <Rows
          empty={t("players.noneListed")}
          rows={whitelist.map((name) => ({
            name,
            menu: menu(name),
            actions: <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={close} />} label={t("players.removeName", { name })} onClick={(event) => void remove(event.currentTarget, name)} />,
          }))}
        />
      }
      foot={<AddPlayer server={server} />}
    />
  );
}

export function BannedPane({ server }: { server: Server }) {
  const { banned } = server;
  const { t } = useTranslation();
  const { unban, menu } = usePlayer(server);
  return (
    <Pane
      title={t("players.banned")}
      note={t("players.count", { count: banned.length })}
      list={
        <Rows
          empty={t("players.noneBanned")}
          rows={banned.map((name) => ({
            name,
            menu: menu(name),
            actions: (
              <Button size="sm" tone="ghost" onClick={(event) => void unban(event.currentTarget, name)}>
                {t("players.unban")}
              </Button>
            ),
          }))}
        />
      }
    />
  );
}
