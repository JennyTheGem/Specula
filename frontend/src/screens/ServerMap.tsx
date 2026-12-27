import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import FullMap from "../components/FullMap";
import ServerPage from "../components/ServerPage";
import { useTitle } from "../useTitle";

function View({ server: { name, map } }: { server: Server }) {
  const { t } = useTranslation();
  useTitle(t("map.title"), name);
  return (
    <div className="board board--one fullMap">
      <h1 tabIndex={-1} className="sr-only">{t("map.title")}</h1>
      <FullMap name={name} map={map} />
    </div>
  );
}

/** For everyone who can see the server. The page for strangers is MapPage. */
export default function ServerMap() {
  return <ServerPage>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
