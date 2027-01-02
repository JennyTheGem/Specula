import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { removeServer } from "../actions";
import type { Server } from "../api";
import AddServer from "../components/AddServer";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { server as serverIcon, trash } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import Alert from "../components/beyond/primitives/alert";
import EmptyState from "../components/beyond/primitives/emptyState";
import ListRow from "../components/beyond/primitives/listRow";
import Skeleton from "../components/beyond/primitives/skeleton";
import { CountdownText } from "../components/CountdownNote";
import Failed from "../components/Failed";
import Loading, { LoadingRows } from "../components/Loading";
import PowerSwitch from "../components/PowerSwitch";
import ServerMenu from "../components/ServerMenu";
import ServerTile from "../components/ServerTile";
import StateText from "../components/StateText";
import { waitingIn } from "../reports";
import { reconnect, useCan, useStore } from "../store";
import { useRemoval } from "../useRemoval";
import { useTitle } from "../useTitle";
import { useUnencrypted } from "../unencrypted";

function ServerRow({ server }: { server: Server }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id, name, state, online, onlineKnown, maxPlayers, backingUp, restoring } = server;
  const { requests, reports } = waitingIn(server);
  const page = `/servers/${id}`;
  const manage = useCan(id)("manage");
  const overall = useCan()("manage");
  const running = state === "online";
  const { stopped, removing, removable } = useRemoval(server);

  return (
    <ServerMenu server={server}>
      <ListRow
        title={name}
        leading={<ServerTile server={server} />}
        description={
          <>
            {!running ? <StateText server={server} /> : server.countdown ? <CountdownText countdown={server.countdown} /> : !onlineKnown ? <StateText server={server} /> : t("servers.players", { online: online.length, max: maxPlayers })}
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
          (manage || requests + reports > 0) && (
            <>
              {requests + reports > 0 && (
                <Button size="sm" tone="primary" onClick={() => void navigate(`${page}/players`)}>
                  {t(reports === 0 ? "servers.requests" : requests === 0 ? "servers.reports" : "servers.waiting", { count: requests + reports })}
                </Button>
              )}
              {manage && <PowerSwitch server={server} />}
              {overall && (
                <Button
                  shape="square"
                  size="sm"
                  tone="ghost"
                  icon={<DrawnIcon icon={trash} dashed={!removable} />}
                  label={t(!stopped ? "servers.removeStopFirst" : backingUp ? "backingUp.remove" : restoring ? "restoring.remove" : "servers.removeName", { name })}
                  status={removing ? "loading" : "idle"}
                  disabled={!removing && !removable}
                  focusableWhenDisabled
                  onClick={(event) => void removeServer(event.currentTarget, server)}
                />
              )}
            </>
          )
        }
      />
    </ServerMenu>
  );
}

export default function Servers() {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const loaded = useStore((s) => s.loaded);
  const lost = useStore((s) => s.lost && !s.loaded);
  const connecting = useStore((s) => s.connecting);
  const ownCopy = useStore((s) => s.ownCopy);
  const unencrypted = useUnencrypted();
  const loading = !loaded && !lost && servers.length === 0;
  const manage = useCan()("manage");
  useTitle(t("servers.title"));

  return (
    <div>
      <header className="pageHead">
        <div>
          <h1 tabIndex={-1}>{t("servers.title")}</h1>
          {servers.length > 0 && <p>{t("servers.summary", { running: servers.filter((s) => s.state === "online").length, total: servers.length })}</p>}
          {loading && (
            <p className="loadingLook">
              <Skeleton shape="text" className="loadingNote" />
            </p>
          )}
        </div>
        {manage && <AddServer />}
      </header>
      <Alert tone="warning" role="note" className="serversNotice" open={manage && unencrypted}>
        {`${t("unencrypted.risk")} ${t("unencrypted.fix")}`}
      </Alert>
      <Alert tone="warning" className="serversNotice" open={ownCopy !== null}>
        {ownCopy && t(`servers.ownCopy.${ownCopy}`)}
      </Alert>
      {lost && <Failed className="loadingPage" again={reconnect} trying={connecting} />}
      {loading && (
        <Loading label={t("servers.loading")}>
          <LoadingRows count={3} face="server" className="" group="serverList" />
        </Loading>
      )}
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
