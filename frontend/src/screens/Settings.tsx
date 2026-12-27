import { useTranslation } from "react-i18next";

import Button, { Switch } from "../components/beyond/primitives/button";
import ColorPopover from "../components/beyond/primitives/colorPopover";
import Field from "../components/beyond/primitives/field";
import Select from "../components/beyond/primitives/select";
import Slider from "../components/beyond/primitives/slider";
import { toast } from "../components/beyond/primitives/toast";
import { useBeyondSettings, useSetBeyondSettings } from "../components/beyond/settings/settings";
import LanguagePicker from "../components/LanguagePicker";
import { DEFAULT_LOOK, setLook, useLook } from "../look";
import { useTitle } from "../useTitle";

const GREEN = "#1f9d65";
const ACCENTS = { green: GREEN, teal: "#14a098", blue: "#3b82f6", violet: "#8b5ef4", magenta: "#cc1aec", rose: "#f0607e", amber: "#e08a1e" } as const;
const TEXT_SIZES = { small: 0.9, normal: 1, large: 1.15, larger: 1.3 } as const;
const SPACINGS = { compact: 0.85, normal: 1, roomy: 1.15 } as const;

const keysOf = <T extends object>(of: T) => Object.keys(of) as (keyof T & string)[];
const nameOf = <T extends Record<string, number>>(of: T, value: number) => keysOf(of).find((key) => of[key] === value) ?? "normal";

export default function Settings() {
  const { t, i18n } = useTranslation();
  const { accent, light, glass } = useLook();
  const settings = useBeyondSettings();
  const change = useSetBeyondSettings();
  useTitle(t("settings.title"));

  const pick = (hex: string) => setLook({ accent: hex.toLowerCase() === GREEN ? null : hex });
  const reset = () => {
    setLook(DEFAULT_LOOK);
    change(null);
    toast.success(t("settings.resetDone"));
  };

  return (
    <div>
      <header className="pageHead">
        <div>
          <h1 tabIndex={-1}>{t("settings.title")}</h1>
          <p>{t("settings.hint")}</p>
        </div>
        <Button tone="secondary" onClick={reset}>
          {t("settings.reset")}
        </Button>
      </header>

      <section className="settings" aria-labelledby="settings-look">
        <h2 id="settings-look">{t("settings.look")}</h2>
        <Field label={t("settings.accent")} hint={t("settings.accentHint")} layout="inline">
          <ColorPopover
            label={t("settings.accent")}
            value={accent ?? GREEN}
            onValueChange={pick}
            throttle={60}
            alpha={false}
            align="end"
            swatches={keysOf(ACCENTS).map((key) => ({ value: ACCENTS[key], label: t(`settings.${key}`) }))}
            swatchesLabel={t("settings.presets")}
            hueLabel={t("settings.hue")}
            areaLabel={t("settings.area")}
            hexLabel={t("settings.hex")}
            eyedropperLabel={t("settings.eyedropper")}
            formatHue={(degrees) => t("settings.hueValue", { degrees })}
            formatArea={(saturation, brightness) => t("settings.areaValue", { saturation, brightness })}
          />
        </Field>
        <Field label={t("settings.light")} hint={t("settings.lightHint")} layout="inline">
          <Switch checked={light} onCheckedChange={(on) => setLook({ light: on })} />
        </Field>
        <Field label={t("settings.glass")} hint={t("settings.glassHint")} layout="inline">
          <Slider value={glass} min={0} max={1} step={0.05} variant="classic" tone="accent" disabled={!light || settings.reduceTransparency} format={(value) => value.toLocaleString(i18n.resolvedLanguage, { style: "percent" })} onValueChange={(value) => setLook({ glass: value })} />
        </Field>
      </section>

      <section className="settings" aria-labelledby="settings-reading">
        <h2 id="settings-reading">{t("settings.reading")}</h2>
        <Field label={t("settings.textSize")} layout="inline">
          <Select value={nameOf(TEXT_SIZES, settings.textSize)} options={keysOf(TEXT_SIZES).map((value) => ({ value, label: t(`settings.${value}`) }))} onValueChange={(value) => change({ textSize: TEXT_SIZES[value as keyof typeof TEXT_SIZES] })} />
        </Field>
        <Field label={t("settings.spacing")} layout="inline">
          <Select value={nameOf(SPACINGS, settings.density)} options={keysOf(SPACINGS).map((value) => ({ value, label: t(`settings.${value}`) }))} onValueChange={(value) => change({ density: SPACINGS[value as keyof typeof SPACINGS] })} />
        </Field>
        <Field label={t("settings.contrast")} hint={t("settings.contrastHint")} layout="inline">
          <Switch checked={settings.highContrast} onCheckedChange={(on) => change({ highContrast: on, reduceTransparency: on })} />
        </Field>
        <Field label={t("settings.motion")} hint={t("settings.motionHint")} layout="inline">
          <Switch checked={settings.reduceMotion === "on"} onCheckedChange={(on) => change({ reduceMotion: on ? "on" : "system" })} />
        </Field>
        <div className="settings__row">
          <span>{t("language.label")}</span>
          <LanguagePicker />
        </div>
      </section>
    </div>
  );
}
