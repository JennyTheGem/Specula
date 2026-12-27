import { useTranslation } from "react-i18next";

import type { Server } from "../../api";
import MaintenanceSwitch from "../MaintenanceSwitch";

/** The same switch as on the dashboard. It works at once, without a save. */
export default function MaintenanceSection({ server }: { server: Server }) {
  const { t } = useTranslation();
  return (
    <section className="settings" aria-labelledby="settings-maintenance">
      <h2 id="settings-maintenance" className="sr-only">{t("maintenance.title")}</h2>
      <MaintenanceSwitch server={server} hint={t("maintenance.hint")} />
    </section>
  );
}
