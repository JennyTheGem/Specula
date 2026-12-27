import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import CommandLine from "../components/CommandLine";
import Pane from "../components/Pane";
import PowerSwitch from "../components/PowerSwitch";
import ServerLog from "../components/ServerLog";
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

export default function Console() {
  return <ServerPage>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
