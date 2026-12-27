import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { wrench } from "./beyond/icons/plain";
import RelativeTime from "./beyond/primitives/relativeTime";

/** Everyone who sees the server reads it. */
export default function MaintenanceNote({ since }: NonNullable<Server["maintenance"]>) {
  const { t } = useTranslation();
  return (
    <div className="maintenanceNote">
      <DrawnIcon icon={wrench} play="off" />
      <div>
        <p className="maintenanceNote__title">{t("maintenance.title")}</p>
        <p className="meta">{t("maintenance.note")}</p>
        <p className="meta">
          {t("maintenance.since")} <RelativeTime date={since} />
        </p>
      </div>
    </div>
  );
}
