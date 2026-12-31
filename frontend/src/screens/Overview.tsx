import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import type { Server } from "../api";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { expand } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import Skeleton from "../components/beyond/primitives/skeleton";
import BackupsPane from "../components/BackupsPane";
import CommandLine from "../components/CommandLine";
import ControlsPane, { LoadingControls } from "../components/ControlsPane";
import Loading, { LoadingList, LoadingPane } from "../components/Loading";
import MapPane from "../components/MapPane";
import Pane from "../components/Pane";
import { LoadingPlayers, OnlinePane, ReportsPane, RequestsPane, WhitelistPane } from "../components/PlayerPanes";
import ServerLog, { LoadingLog } from "../components/ServerLog";
import ServerPage from "../components/ServerPage";
import { useCan } from "../store";
import { useTitle } from "../useTitle";

function Board({ server }: { server: Server }) {
  const { t } = useTranslation();
  const may = useCan(server.id);
  const manage = may("manage");
  const players = may("players");
  useTitle(server.name);
  const reports = server.reports && server.reports.length > 0 && <ReportsPane server={server} />;
  const open = (
    <Button asChild shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={expand} />} label={t("console.open")}>
      <Link to={`/servers/${server.id}/console`} />
    </Button>
  );

  return (
    <div className={manage ? "board" : "board board--even board--map"}>
      <div className="column column--lead">
        <ControlsPane server={server} />
        <OnlinePane server={server} />
      </div>
      <div className="column">
        {(server.requests.length > 0 || !players) && <RequestsPane server={server} />}
        {!manage && reports}
        {players && <WhitelistPane server={server} />}
      </div>
      {manage ? (
        <>
          <div className="column">
            <BackupsPane server={server} />
            {reports}
          </div>
          <div className="column column--console">
            <Pane className="pane--console" title={t("console.title")} note={t("console.live")} action={open} foot={<CommandLine server={server} />}>
              <ServerLog server={server} compact />
            </Pane>
            <MapPane server={server} />
          </div>
        </>
      ) : (
        <div className="column column--map">
          <MapPane server={server} />
        </div>
      )}
    </div>
  );
}

/** The same columns as above. Whether someone asks to join is not known yet. */
function LoadingBoard() {
  const { t } = useTranslation();
  const may = useCan(useParams().id);
  const manage = may("manage");
  const map = (
    <LoadingPane fill={false} title={t("map.title")}>
      <Skeleton className="map loadingMap" />
    </LoadingPane>
  );

  return (
    <Loading label={t("servers.loading")} className={manage ? "board" : "board board--even board--map"}>
      <div className="column column--lead">
        <LoadingControls manage={manage} />
        <LoadingPane title={t("players.online")} />
      </div>
      <div className="column">
        {may("players") ? <LoadingPlayers title={t("players.whitelist")} lines={1} foot /> : <LoadingPlayers title={t("players.requests")} />}
      </div>
      {manage ? (
        <>
          <div className="column">
            <LoadingPane title={t("backups.title")}>
              <LoadingList face="none" />
            </LoadingPane>
          </div>
          <div className="column column--console">
            <Pane className="pane--console" title={t("console.title")} note={t("console.live")} foot={<Skeleton className="loadingControl" />}>
              <LoadingLog />
            </Pane>
            {map}
          </div>
        </>
      ) : (
        <div className="column column--map">{map}</div>
      )}
    </Loading>
  );
}

export default function Overview() {
  return <ServerPage loading={<LoadingBoard />}>{(server) => <Board key={server.id} server={server} />}</ServerPage>;
}
