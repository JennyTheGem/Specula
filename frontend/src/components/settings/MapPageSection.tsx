import { useTranslation } from "react-i18next";

import type { Server } from "../../api";
import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import type { SectionProps } from "../GeneralSettings";
import PageLink from "./PageLink";
import "./publicPages.css";

type Props = Pick<SectionProps<"map">, "values" | "onChange"> & { server: Pick<Server, "id"> };

/** Who can open the map of one server on its own page. */
export default function MapPageSection({ server, values, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <div className="settings">
      <Field label={t("statusPage.public")} hint={t("mapPage.publicHint")} layout="inline">
        <Switch checked={values.public} onCheckedChange={(on) => onChange({ public: on })} />
      </Field>
      <PageLink path={`/map/${server.id}`} />
      <Field label={t("mapPage.players")} hint={t("mapPage.playersHint")} layout="inline">
        <Switch checked={values.players} onCheckedChange={(on) => onChange({ players: on })} />
      </Field>
    </div>
  );
}
