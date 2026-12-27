import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Server } from "../api";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { fullscreen } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import MapFrame from "./MapFrame";
import Pane from "./Pane";

export default function MapPane({ server: { id, name, map } }: { server: Server }) {
  const { t } = useTranslation();
  return (
    <Pane
      fill={false}
      title={t("map.title")}
      note={t(map ? "map.hint" : "map.off")}
      action={
        map ? (
          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={fullscreen} />} label={t("map.open")} asChild>
            <Link to={`/servers/${id}/map`} />
          </Button>
        ) : (
          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={fullscreen} dashed />} label={t("map.open")} disabled />
        )
      }
    >
      {map && <MapFrame name={name} src={map} />}
    </Pane>
  );
}
