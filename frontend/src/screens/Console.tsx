import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import Skeleton from "../components/beyond/primitives/skeleton";
import CommandLine from "../components/CommandLine";
import Loading from "../components/Loading";
import Pane from "../components/Pane";
import PowerSwitch from "../components/PowerSwitch";
import ServerLog, { LoadingLog } from "../components/ServerLog";
import ServerPage from "../components/ServerPage";
import StateText from "../components/StateText";
import { useTitle } from "../useTitle";

function View({ server }: { server: Server }) {
  const { t } = useTranslation();
  useTitle(t("console.title"), server.name);
  return (
    <div className="board board--one">
      <Pane
        as="h1"
        className="pane--console"
        title={t("console.title")}
        note={
          <>
            <StateText server={server} />
            {server.maintenance && `, ${t("maintenance.beside")}`}
          </>
        }
        action={<PowerSwitch server={server} />}
        foot={<CommandLine server={server} />}
      >
        <ServerLog server={server} />
      </Pane>
    </div>
  );
}

function LoadingConsole() {
  const { t } = useTranslation();
  useTitle(t("console.title"));
  return (
    <Loading label={t("servers.loading")} className="board board--one">
      <Pane as="h1" className="pane--console" title={t("console.title")} note={<Skeleton shape="text" className="loadingNote" />} foot={<Skeleton className="loadingControl" />}>
        <LoadingLog />
      </Pane>
    </Loading>
  );
}

export default function Console() {
  return <ServerPage loading={<LoadingConsole />}>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
