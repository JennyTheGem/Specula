import { useTranslation } from "react-i18next";

export default function MapFrame({ name, src }: { name: string; src: string }) {
  const { t } = useTranslation();
  // A new address gets a new frame: in the old one it would be a step for the back button.
  return <iframe key={src} className="map" src={src} title={t("map.frame", { name })} sandbox="allow-scripts" loading="lazy" />;
}
