import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { externalLink } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Pane from "./Pane";

export default function MapPane({ server: { name, map } }: { server: Server }) {
  const { t } = useTranslation();
  return (
    <Pane
      fill={false}
      title={t("map.title")}
      note={t(map ? "map.hint" : "map.off")}
      action={
        map ? (
          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={externalLink} />} label={t("map.open")} href={map} external newTabLabel="" />
        ) : (
          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={externalLink} dashed />} label={t("map.open")} disabled />
        )
      }
    >
      {map && <iframe className="map" src={map} title={t("map.frame", { name })} sandbox="allow-scripts" loading="lazy" />}
    </Pane>
  );
}
