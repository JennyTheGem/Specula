import { useTranslation } from "react-i18next";

import type { SectionProps } from "../GeneralSettings";
import MaintenanceSwitch from "../MaintenanceSwitch";
import { SwitchField } from "./fields";

/** The same switch as on the dashboard, it works at once. Who can always join waits for the Save bar. */
export default function MaintenanceSection({ server, values, onChange }: SectionProps<"maintenance">) {
  const { t } = useTranslation();
  return (
    <>
      <section className="settings" aria-labelledby="settings-maintenance">
        <h2 id="settings-maintenance" className="sr-only">{t("maintenance.title")}</h2>
        <MaintenanceSwitch server={server} hint={t("maintenance.hint")} />
      </section>
      <section className="settings" aria-labelledby="settings-always">
        <h2 id="settings-always">{t("maintenance.always")}</h2>
        <SwitchField label={t("maintenance.alwaysOperators")} value={values.operators} onChange={(operators) => onChange({ operators })} />
        <SwitchField label={t("maintenance.alwaysAdmins")} hint={t("maintenance.alwaysAdminsHint")} value={values.admins} onChange={(admins) => onChange({ admins })} />
      </section>
    </>
  );
}
