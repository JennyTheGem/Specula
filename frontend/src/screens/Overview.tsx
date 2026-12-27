import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Server } from "../api";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { expand } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import BackupsPane from "../components/BackupsPane";
import CommandLine from "../components/CommandLine";
import ControlsPane from "../components/ControlsPane";
import MapPane from "../components/MapPane";
import Pane from "../components/Pane";
import { OnlinePane, RequestsPane, WhitelistPane } from "../components/PlayerPanes";
import ServerLog from "../components/ServerLog";
import ServerPage from "../components/ServerPage";
import { useTitle } from "../useTitle";

function Board({ server }: { server: Server }) {
  const { t } = useTranslation();
  useTitle(server.name);
  const open = (
    <Button asChild shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={expand} />} label={t("console.open")}>
      <Link to={`/servers/${server.id}/console`} />
    </Button>
  );

  return (
    <div className="board">
      <div className="column column--lead">
        <ControlsPane server={server} />
        <OnlinePane server={server} />
      </div>
      <div className="column">
        {server.requests.length > 0 && <RequestsPane server={server} />}
        <WhitelistPane server={server} />
      </div>
      <div className="column">
        <BackupsPane server={server} />
      </div>
      <div className="column column--console">
        <Pane className="pane--console" title={t("console.title")} note={t("console.live")} action={open} foot={<CommandLine server={server} />}>
          <ServerLog server={server} compact />
        </Pane>
        <MapPane server={server} />
      </div>
    </div>
  );
}

export default function Overview() {
  return <ServerPage>{(server) => <Board key={server.id} server={server} />}</ServerPage>;
}
