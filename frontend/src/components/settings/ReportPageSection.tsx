import { useTranslation } from "react-i18next";

import type { Server } from "../../api";
import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import type { SectionProps } from "../GeneralSettings";
import PageLink from "./PageLink";
import "./publicPages.css";

type Props = Pick<SectionProps<"report">, "saved" | "values" | "onChange"> & { server: Pick<Server, "id"> };

/** Whether players can report someone without Discord. */
export default function ReportPageSection({ server, saved, values, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <div className="settings">
      <Field label={t("statusPage.public")} hint={t("reportPage.publicHint")} layout="inline">
        <Switch checked={values.public} onCheckedChange={(on) => onChange({ public: on })} />
      </Field>
      <PageLink path={`/report/${server.id}`} works={saved.public} hint={saved.public ? undefined : t("statusPage.linkOff")} />
    </div>
  );
}
