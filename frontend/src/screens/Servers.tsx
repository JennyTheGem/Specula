import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { copy, isStopped, removeServer, restart, start, stop } from "../actions";
import type { Server } from "../api";
import AddServer from "../components/AddServer";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { copy as copyIcon, grid, play, restart as restartIcon, server as serverIcon, sliders, stop as stopIcon, terminal, trash, users } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import ContextMenu from "../components/beyond/primitives/contextMenu";
import type { MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import EmptyState from "../components/beyond/primitives/emptyState";
import ListRow from "../components/beyond/primitives/listRow";
import Skeleton from "../components/beyond/primitives/skeleton";
import { CountdownText } from "../components/CountdownNote";
import PowerSwitch from "../components/PowerSwitch";
import ServerTile from "../components/ServerTile";
import StateText from "../components/StateText";
import { useCan, useStore } from "../store";
import { useTitle } from "../useTitle";

function ServerRow({ server }: { server: Server }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id, name, state, online, maxPlayers, requests, address, backingUp } = server;
  const page = `/servers/${id}`;
  const manage = useCan(id)("manage");
  const running = state === "online";
  const stopped = isStopped(server);
  const removable = stopped && !backingUp;

  const power: MenuEntry[] = [
    stopped
      ? { id: "start", label: t("power.start"), icon: <DrawnIcon icon={play} dashed={backingUp} />, disabled: backingUp, onSelect: () => void start(server) }
      : { id: "stop", label: t("power.stop"), icon: <DrawnIcon icon={stopIcon} dashed={!running} />, disabled: !running, onSelect: () => stop(server) },
    { id: "restart", label: t("power.restart"), icon: <DrawnIcon icon={restartIcon} dashed={!running} />, disabled: !running, onSelect: () => restart(server) },
  ];
  const consoleEntry: MenuEntry = { id: "console", label: t("nav.console"), icon: <DrawnIcon icon={terminal} />, onSelect: () => void navigate(`${page}/console`) };
  const settingsEntry: MenuEntry = { id: "settings", label: t("settings.server.title"), icon: <DrawnIcon icon={sliders} />, onSelect: () => void navigate(`${page}/settings`) };
  const removal = (row: Element): MenuEntry[] => [
    { type: "divider", id: "end" },
    { id: "remove", label: t("servers.remove"), icon: <DrawnIcon icon={trash} dashed={!removable} />, tone: "danger", disabled: !removable, onSelect: () => void removeServer(row, server) },
  ];

  const menu = (row: Element): MenuEntry[] => [
    { id: "open", label: t("nav.overview"), icon: <DrawnIcon icon={grid} />, onSelect: () => void navigate(page) },
    ...(manage ? [consoleEntry] : []),
    { id: "players", label: t("nav.players"), icon: <DrawnIcon icon={users} />, onSelect: () => void navigate(`${page}/players`) },
    ...(manage ? [settingsEntry] : []),
    { type: "divider", id: "power" },
    ...(manage ? power : []),
    { id: "copy", label: t("menu.copyAddress"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(address) },
    ...(manage ? removal(row) : []),
  ];

  return (
    <ContextMenu items={menu} label={name}>
      <ListRow
        title={name}
        leading={<ServerTile server={server} />}
        description={
          <>
            {!running ? <StateText server={server} /> : server.countdown ? <CountdownText countdown={server.countdown} /> : t("servers.players", { online: online.length, max: maxPlayers })}
            {server.maintenance && <span className="maintenanceWord">{`, ${t("maintenance.beside")}`}</span>}
          </>
        }
        href={page}
        onSelect={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          void navigate(page);
        }}
        showActions="always"
        actionsLabel={name}
        actions={
          (manage || requests.length > 0) && (
            <>
              {requests.length > 0 && (
                <Button size="sm" tone="primary" onClick={() => void navigate(`${page}/players`)}>
                  {t("servers.requests", { count: requests.length })}
                </Button>
              )}
              {manage && (
                <>
                  <PowerSwitch server={server} />
                  <Button
                    shape="square"
                    size="sm"
                    tone="ghost"
                    icon={<DrawnIcon icon={trash} dashed={!removable} />}
                    label={t(!stopped ? "servers.removeStopFirst" : backingUp ? "backingUp.remove" : "servers.removeName", { name })}
                    disabled={!removable}
                    focusableWhenDisabled
                    onClick={(event) => void removeServer(event.currentTarget, server)}
                  />
                </>
              )}
            </>
          )
        }
      />
    </ContextMenu>
  );
}

export default function Servers() {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const loaded = useStore((s) => s.loaded);
  const manage = useCan()("manage");
  useTitle(t("servers.title"));

  return (
    <div>
      <header className="pageHead">
        <div>
          <h1 tabIndex={-1}>{t("servers.title")}</h1>
          {servers.length > 0 && <p>{t("servers.summary", { running: servers.filter((s) => s.state === "online").length, total: servers.length })}</p>}
        </div>
        {manage && <AddServer />}
      </header>
      {!loaded && <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("servers.loading")} />}
      {loaded && servers.length === 0 && <EmptyState icon={<DrawnIcon icon={serverIcon} dashed />} title={t("servers.none")} description={t(manage ? "servers.noneHint" : "servers.noneGiven")} />}
      {servers.length > 0 && (
        <ListRow.Group className="serverList">
          {servers.map((server) => (
            <ServerRow key={server.id} server={server} />
          ))}
        </ListRow.Group>
      )}
    </div>
  );
}
