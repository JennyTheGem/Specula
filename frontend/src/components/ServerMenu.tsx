import { useEffect, useRef, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { copy, holdFocus, isHeld, removeServer, restart, start, stop } from "../actions";
import type { Server } from "../api";
import { useCan } from "../store";
import { useRemoval } from "../useRemoval";
import { useStop } from "../useStop";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { copy as copyIcon, grid, play, restart as restartIcon, sliders, stop as stopIcon, terminal, trash, users } from "./beyond/icons/plain";
import ContextMenu from "./beyond/primitives/contextMenu";
import type { MenuEntry } from "./beyond/primitives/dropdownMenu";

type Props = { server: Server; onRemoved?: () => void; children: ReactElement };

/** The right-click menu of a server, on whatever stands for it. */
export default function ServerMenu({ server, onRemoved, children }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id, name, state, address } = server;
  const page = `/servers/${id}`;
  const manage = useCan(id)("manage");
  const overall = useCan()("manage");
  const { stopped, powering, removing, removable } = useRemoval(server);
  const busy = powering || removing;
  const noStart = isHeld(server) || busy;
  const noRestart = state !== "online" || busy;
  const noStop = !useStop(server).stoppable || removing || (powering && state !== "starting");

  // The server can leave while its menu has the focus.
  const refocus = useRef<(() => void) | null>(null);
  useEffect(() => () => void (refocus.current && requestAnimationFrame(refocus.current)), []);

  const remove = async (row: Element) => {
    if (await removeServer(row, server)) onRemoved?.();
  };

  const power: MenuEntry[] = [
    stopped
      ? { id: "start", label: t("power.start"), icon: <DrawnIcon icon={play} dashed={noStart} />, disabled: noStart, onSelect: () => void start(server) }
      : { id: "stop", label: t("power.stop"), icon: <DrawnIcon icon={stopIcon} dashed={noStop} />, disabled: noStop, onSelect: () => stop(server) },
    { id: "restart", label: t("power.restart"), icon: <DrawnIcon icon={restartIcon} dashed={noRestart} />, disabled: noRestart, onSelect: () => restart(server) },
  ];
  const consoleEntry: MenuEntry = { id: "console", label: t("nav.console"), icon: <DrawnIcon icon={terminal} />, onSelect: () => void navigate(`${page}/console`) };
  const settingsEntry: MenuEntry = { id: "settings", label: t("settings.server.title"), icon: <DrawnIcon icon={sliders} />, onSelect: () => void navigate(`${page}/settings`) };
  const removal = (row: Element): MenuEntry[] => [
    { type: "divider", id: "end" },
    { id: "remove", label: t("servers.remove"), icon: <DrawnIcon icon={trash} dashed={!removable || busy} />, tone: "danger", disabled: !removable || busy, onSelect: () => void remove(row) },
  ];

  const menu = (row: Element): MenuEntry[] => [
    { id: "open", label: t("nav.overview"), icon: <DrawnIcon icon={grid} />, onSelect: () => void navigate(page) },
    ...(manage ? [consoleEntry] : []),
    { id: "players", label: t("nav.players"), icon: <DrawnIcon icon={users} />, onSelect: () => void navigate(`${page}/players`) },
    ...(manage ? [settingsEntry] : []),
    { type: "divider", id: "power" },
    ...(manage ? power : []),
    { id: "copy", label: t("menu.copyAddress"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(address) },
    ...(overall ? removal(row) : []),
  ];

  return (
    <ContextMenu items={menu} label={name} onOpenChange={(open) => (refocus.current = open ? holdFocus(document.activeElement!) : null)}>
      {children}
    </ContextMenu>
  );
}
