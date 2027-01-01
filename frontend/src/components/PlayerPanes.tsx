import { Fragment, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { holdFocus, playerKey } from "../actions";
import { api, type Server } from "../api";
import { isPlayerName, playerPath, samePlayer } from "../playerName";
import { writersOf } from "../reports";
import { useCan, useRealServer, useWaiting } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { block, check, close, userRemove } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import type { MenuEntry } from "./beyond/primitives/dropdownMenu";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import ListRow from "./beyond/primitives/listRow";
import Popover from "./beyond/primitives/popover";
import RelativeTime from "./beyond/primitives/relativeTime";
import Skeleton from "./beyond/primitives/skeleton";
import InviteLinks from "./InviteLinks";
import { LoadingRows } from "./Loading";
import Pane from "./Pane";
import PaneSearch from "./PaneSearch";
import { onlyOnce, usePlayer, useReport, useRequest, type Act } from "./playerActions";
import PlayerFace from "./PlayerFace";
import { ReportedBy, ReportWho } from "./ReportWho";
import TimeLeft from "./TimeLeft";

type Row = {
  name: string;
  discord?: string;
  showDiscord?: boolean;
  /** Found by this too, the description shows it. */
  also?: string;
  description?: ReactNode;
  actions?: ReactNode;
  menu?: (row: Element) => MenuEntry[];
  id?: string;
  /** Something from its menu runs that has no button in the row. */
  waits?: boolean;
};

const plain = (text: string) => text.trim().replace(/^@/, "").toLowerCase();

/** A pane with players and a search over their Minecraft and Discord names. */
export function PlayersPane({ serverId, rows, empty, extra, hint, ...pane }: { serverId: string; rows: Row[]; empty: string; /** Stands before the search. */ extra?: ReactNode; /** Scrolls along under the rows. */ hint?: string } & Omit<ComponentProps<typeof Pane>, "list" | "action">) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const wanted = plain(query);
  const has = (text = "") => text.toLowerCase().includes(wanted);
  const found = rows
    .filter(({ name, discord, also }) => has(name) || has(discord) || has(also))
    // Found by the Discord name only: it shows, so the row explains itself.
    .map((row) => ({ ...row, showDiscord: row.showDiscord || (!has(row.name) && !has(row.also)) }));
  return (
    <Pane
      {...pane}
      action={
        <>
          {extra}
          {/* With text in it the field stays, also when the last player of the list leaves. */}
          {(rows.length > 0 || query !== "") && (
            <PaneSearch list={pane.title} value={query} onChange={setQuery} />
          )}
        </>
      }
      list={
        <>
          <Rows serverId={serverId} rows={found} empty={rows.length > 0 ? t("players.noMatch", { query: query.trim() }) : empty} />
          {hint && <p className="meta pane__hint">{hint}</p>}
          <span role="status" className="sr-only">
            {wanted && rows.length > 0 && t("players.found", { count: found.length })}
          </span>
        </>
      }
    />
  );
}

function Rows({ serverId, rows, empty }: { serverId: string; rows: Row[]; empty: string }) {
  if (rows.length === 0) return <p className="pane__empty">{empty}</p>;
  return (
    <ListRow.Group onClickCapture={onlyOnce}>
      {rows.map(({ id, name, discord, showDiscord, description: more, actions, menu, waits }) => {
        const key = id ?? name;
        const description = discord && showDiscord ? <>@{discord}{more && <>, {more}</>}</> : more;
        // Not ListRow's href: a note in the row is a button of its own, and a link cannot hold one.
        const link = (
          <Link className="playerLink" to={playerPath(serverId, name)} state={{ toTitle: true }} draggable={false}>
            {name}
          </Link>
        );
        const row = <ListRow className="playerRow" status={waits ? "loading" : "idle"} title={link} description={description} leading={<PlayerFace name={name} src={api.face(name)} />} showActions="always" actionsLabel={name} actions={actions} />;
        return menu ? <ContextMenu key={key} items={menu} label={name}>{row}</ContextMenu> : <Fragment key={key}>{row}</Fragment>;
      })}
    </ListRow.Group>
  );
}

/** One line in the row, all of it on a click. children and acts stand under it then. */
function RequestNote({ title, who, about, note, acts, children }: { title: string; /** Over the text. */ who?: ReactNode; /** Whom acts are for. */ about?: string; note: string; acts?: Act[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const line = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();

  // Someone else can answer the request while the note is open.
  useEffect(() => {
    const button = line.current;
    if (!open || !button) return;
    const refocus = holdFocus(button);
    return () => void requestAnimationFrame(() => button.isConnected || refocus());
  }, [open]);

  // Closed first: a sheet that leaves with its page gives the focus to the first button there is.
  const leave = (event: MouseEvent) => {
    const to = (event.target as Element).closest("a")?.getAttribute("href");
    if (!to || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    setOpen(false);
    requestAnimationFrame(() => void navigate(to, { state: { toTitle: true } }));
  };

  return (
    <Popover side="bottom" align="start" open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button ref={line} type="button" className="requestNote">
          <span>{note}</span>
        </button>
      </Popover.Trigger>
      <Popover.Content title={title}>
        {who && <div onClickCapture={leave}>{who}</div>}
        <p className="requestNote__all">{note}</p>
        {children}
        {acts && (
          <div className="reportActs" role="group" aria-label={about}>
            {acts.map(({ id, label, icon, off, runs, danger, run }) => (
              <Popover.Close key={id} size="sm" tone={danger ? "danger" : "secondary"} icon={<DrawnIcon icon={icon} dashed={off} />} status={runs ? "loading" : "idle"} disabled={off} focusableWhenDisabled onClick={() => void (line.current && run(line.current))}>
                {label}
              </Popover.Close>
            ))}
          </div>
        )}
      </Popover.Content>
    </Popover>
  );
}

/** A list whose players have not arrived. foot: a form comes under it. */
export function LoadingPlayers({ title, lines, foot, className }: { title: string; lines?: 1 | 2; foot?: boolean; className?: string }) {
  return <Pane className={className} title={title} note={<Skeleton shape="text" className="loadingNote" />} list={<LoadingRows lines={lines} />} foot={foot && <Skeleton className="loadingControl" />} />;
}

/** links: with the button for the invite links, for those who may make some. */
export function RequestsPane({ server, links }: { server: Server; links?: boolean }) {
  const { id, requests } = server;
  const { t } = useTranslation();
  const players = useCan(id)("players");
  const { answer, menu } = useRequest(id);

  return (
    <PlayersPane
      serverId={id}
      className="pane--requests"
      extra={links && players && server.links && <InviteLinks server={server} links={server.links} />}
      title={t("players.requests")}
      note={t("players.waiting", { count: requests.length })}
      empty={t("players.noRequests")}
      rows={requests.map((request) => ({
        id: request.id,
        name: request.name,
        discord: request.discord ?? undefined,
        showDiscord: true,
        description: (
          <>
            {request.discord === null && `${t("players.fromLink")}, `}
            <RelativeTime date={request.at} />
            {request.note && <RequestNote title={t("players.noteFrom", { name: request.name })} note={request.note} />}
          </>
        ),
        actions: (
          <>
            <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={close} />} label={t("players.declineName", { name: request.name })} onClick={(event) => answer(request, false)(event.currentTarget)} />
            <Button shape="square" size="sm" tone="primary" icon={<DrawnIcon icon={check} />} label={t("players.acceptName", { name: request.name })} onClick={(event) => answer(request, true)(event.currentTarget)} />
          </>
        ),
        menu: menu(request),
      }))}
    />
  );
}

/** What players wrote with /report or on the report page. */
export function ReportsPane({ server }: { server: Server }) {
  const { id } = server;
  const { t } = useTranslation();
  const { acts, menu, discordOf } = usePlayer(server);
  const close = useReport(id);
  const reports = server.reports ?? [];
  const pane = useRef<HTMLDivElement>(null);

  // The pane itself can leave with its last report.
  useEffect(() => {
    const inside = pane.current;
    const refocus = inside && holdFocus(inside);
    return () => void requestAnimationFrame(() => inside?.isConnected || refocus?.());
  }, []);

  return (
    <PlayersPane
      serverId={id}
      className="pane--requests"
      extra={<span ref={pane} hidden />}
      title={t("reports.title")}
      note={t("reports.open", { count: reports.length })}
      empty={t("reports.none")}
      rows={reports.map((report) => ({
        id: report.id,
        name: report.player,
        discord: discordOf(report.player),
        also: [report.by, ...writersOf(report, server.discordNames)].join("\n"),
        description: (
          <>
            <ReportedBy server={server} report={report} />
            <RequestNote title={t("reports.one")} who={<ReportWho server={server} report={report} />} about={report.player} note={report.text} acts={acts(report.player).slice(1)}>
              {report.from === "page" && <p className="meta">{t("reports.typed", { name: report.by })}</p>}
              {report.discord !== null && <p className="meta">{t("reports.picked", { name: report.discord })}</p>}
            </RequestNote>
          </>
        ),
        actions: <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={check} />} label={t("reports.closeName", { name: report.player })} tooltipSide="left" onClick={(event) => close(report, event.currentTarget)} />,
        menu: (row) => [...menu(report.player)(row), { type: "divider", id: "report" }, { id: "close", label: t("reports.close"), icon: <DrawnIcon icon={check} />, onSelect: () => close(report, row) }],
      }))}
    />
  );
}

export function OnlinePane({ server }: { server: Server }) {
  const { state, online, onlineKnown, maxPlayers } = server;
  const { t } = useTranslation();
  const { allowed, runs, looks, kick, ban, menu, discordOf } = usePlayer(server);
  // While it stops the players are still listed, but nothing reaches them.
  const off = state !== "online";

  const button = (name: string, act: "kick" | "ban") => {
    const look = looks(name, act, off);
    const kicks = act === "kick";
    return (
      <Button
        shape="square"
        size="sm"
        tone="ghost"
        icon={<DrawnIcon icon={kicks ? userRemove : block} dashed={look.disabled} />}
        label={t(kicks ? "players.kickName" : "players.banName", { name })}
        onClick={(event) => void (kicks ? kick : ban)(event.currentTarget, name)}
        {...look}
      />
    );
  };

  return (
    <PlayersPane
      serverId={server.id}
      title={t("players.online")}
      note={onlineKnown ? t("servers.players", { online: online.length, max: maxPlayers }) : undefined}
      empty={t(onlineKnown ? "players.noneOnline" : "players.notKnown")}
      rows={online.map(({ name, joinedAt }) => ({
        name,
        discord: discordOf(name),
        menu: allowed ? menu(name) : undefined,
        waits: runs(name)?.late && runs(name)?.act === "deop",
        description: <RelativeTime date={joinedAt} />,
        actions: allowed && (
          <>
            {button(name, "kick")}
            {button(name, "ban")}
          </>
        ),
      }))}
    />
  );
}

function AddPlayer({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { allow } = usePlayer(server);
  const [typed, setTyped] = useState("");
  // What was typed is on its way: the field is empty meanwhile, and has it back when that fails.
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState("");
  const waits = useWaiting(server.id, playerKey(typed)) !== undefined;
  const real = useRealServer(server.id)?.whitelist;
  // Any other news of the server can have the name in it before the game took it.
  const name = sent !== null && (waits || real?.some((other) => samePlayer(other, typed))) ? "" : typed;

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const player = name.trim();
    if (!isPlayerName(player)) return setError(t("players.nameError"));
    if (server.whitelist.some((other) => samePlayer(other, player))) return setError(t("players.already", { name: player }));
    setTyped(player);
    setSent(player);
    const then = () => {
      setSent((now) => (now === player ? null : now));
      setTyped((now) => (now === player ? "" : now));
    };
    allow(player, { then });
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
            setTyped(e.target.value);
            setSent(null);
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
  const { runs, looks, remove, menu, discordOf } = usePlayer(server);

  return (
    <PlayersPane
      serverId={server.id}
      title={t("players.whitelist")}
      note={t("players.count", { count: whitelist.length })}
      empty={t("players.noneListed")}
      rows={whitelist.map((name) => ({
        name,
        discord: discordOf(name),
        menu: menu(name),
        waits: runs(name)?.late,
        actions: <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={close} dashed={runs(name)?.late} />} label={t("players.removeName", { name })} tooltipSide="left" onClick={(event) => remove(event.currentTarget, name)} {...looks(name, "remove")} />,
      }))}
      foot={<AddPlayer server={server} />}
    />
  );
}

export function BannedPane({ server }: { server: Server }) {
  const { banned } = server;
  const { t } = useTranslation();
  const { runs, looks, unban, menu, discordOf } = usePlayer(server);
  return (
    <PlayersPane
      serverId={server.id}
      title={t("players.banned")}
      note={t("players.count", { count: banned.length })}
      empty={t("players.noneBanned")}
      rows={banned.map(({ player: name, until, reason, discord: there }) => ({
        name,
        discord: discordOf(name),
        menu: menu(name),
        waits: runs(name)?.late,
        description: (
          <>
            <TimeLeft until={until} />
            {there && `, ${t(`bans.discord.${there}`)}`}
            {reason && <RequestNote title={t("bans.reasonTitle", { name })} note={reason} />}
          </>
        ),
        actions: (
          <Button size="sm" tone="ghost" onClick={(event) => unban(event.currentTarget, name)} {...looks(name, "unban")}>
            {t("players.unban")}
          </Button>
        ),
      }))}
    />
  );
}
