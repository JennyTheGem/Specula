import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { drawnAccent, GREEN } from "../../accent";
import ColorPopover from "../beyond/primitives/colorPopover";

const ACCENTS = { green: GREEN, teal: "#14a098", blue: "#3b82f6", violet: "#8b5ef4", magenta: "#cc1aec", rose: "#f0607e", amber: "#e08a1e" } as const;
const KEYS = Object.keys(ACCENTS) as (keyof typeof ACCENTS)[];

/** The swatch that opens the accent colours, for a person's own and for a server's. It shows the colour as it is drawn. */
export default function AccentPicker({ value, shown = value, onChange }: { value: string; shown?: string; onChange: (hex: string) => void }) {
  const { t } = useTranslation();
  return (
    <ColorPopover
      className="accentSwatch"
      style={{ "--drawn": drawnAccent(shown) } as CSSProperties}
      label={t("settings.accent")}
      value={value}
      onValueChange={onChange}
      throttle={60}
      alpha={false}
      align="end"
      swatches={KEYS.map((key) => ({ value: ACCENTS[key], label: t(`settings.${key}`) }))}
      swatchesLabel={t("settings.presets")}
      hueLabel={t("settings.hue")}
      areaLabel={t("settings.area")}
      hexLabel={t("settings.hex")}
      eyedropperLabel={t("settings.eyedropper")}
      formatHue={(degrees) => t("settings.hueValue", { degrees })}
      formatArea={(saturation, brightness) => t("settings.areaValue", { saturation, brightness })}
    />
  );
}
