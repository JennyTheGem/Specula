import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import MapFrame from "./MapFrame";

/** The map as a whole page, in a parent with the class fullMap. */
export default function FullMap({ name, map }: { name: string; map: string | null }) {
  const { t } = useTranslation();

  // The link that led here is gone, or the map that had the focus.
  useEffect(() => {
    if (document.activeElement === document.body) document.querySelector<HTMLElement>("main")?.focus();
  }, [map]);

  return map ? <MapFrame name={name} src={map} /> : <p>{t("mapPage.off")}</p>;
}
