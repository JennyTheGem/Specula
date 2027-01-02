import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import { happenedAt } from "../clock";
import { openTo } from "../maintenance";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { wrench } from "./beyond/icons/plain";
import RelativeTime from "./beyond/primitives/relativeTime";

/** Everyone who sees the server reads it. */
export default function MaintenanceNote({ since, always }: NonNullable<Server["maintenance"]>) {
  const { t } = useTranslation();
  const at = useMemo(() => happenedAt(since), [since]);
  return (
    <div className="maintenanceNote">
      <DrawnIcon icon={wrench} play="off" />
      <div>
        <p className="maintenanceNote__title">{t("maintenance.title")}</p>
        <p className="meta">{t("maintenance.note", { who: t(`maintenance.who.${openTo(always)}`) })}</p>
        <p className="meta">
          {t("maintenance.since")} <RelativeTime date={at} />
        </p>
      </div>
    </div>
  );
}
