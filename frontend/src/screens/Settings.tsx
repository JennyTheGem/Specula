import { useTranslation } from "react-i18next";

import { homepage as SOURCE, version } from "../../../package.json";
import { GREEN, type Theme } from "../accent";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { moon, sun } from "../components/beyond/icons/plain";
import Button, { Switch } from "../components/beyond/primitives/button";
import { SWITCHER_LOOK } from "../components/beyond/primitives/button/groupContext";
import Field from "../components/beyond/primitives/field";
import Select from "../components/beyond/primitives/select";
import Slider from "../components/beyond/primitives/slider";
import { toast } from "../components/beyond/primitives/toast";
import { useBeyondSettings, useSetBeyondSettings } from "../components/beyond/settings/settings";
import LanguagePicker from "../components/LanguagePicker";
import AccentPicker from "../components/settings/AccentPicker";
import CallsSection from "../components/settings/CallsSection";
import { DEFAULT_LOOK, setLook, useLook } from "../look";
import { useCan } from "../store";
import { useTitle } from "../useTitle";

const SUPPORT = "https://ko-fi.com/jennythegem";
const TEXT_SIZES = { small: 0.9, normal: 1, large: 1.15, larger: 1.3 } as const;
const SPACINGS = { compact: 0.85, normal: 1, roomy: 1.15 } as const;

const keysOf = <T extends object>(of: T) => Object.keys(of) as (keyof T & string)[];
const nameOf = <T extends Record<string, number>>(of: T, value: number) => keysOf(of).find((key) => of[key] === value) ?? "normal";

export default function Settings() {
  const { t, i18n } = useTranslation();
  const { theme, accent, light, glass } = useLook();
  const settings = useBeyondSettings();
  const change = useSetBeyondSettings();
  const manage = useCan()("manage");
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
          <p>{t(manage ? "settings.hintAdmin" : "settings.hint")}</p>
        </div>
        <Button tone="secondary" onClick={reset}>
          {t("settings.reset")}
        </Button>
      </header>

      <section className="settings" aria-labelledby="settings-look">
        <h2 id="settings-look">{t("settings.look")}</h2>
        <Field label={t("settings.theme")} layout="inline">
          <Button.Group type="switcher" value={theme} onValueChange={(next) => setLook({ theme: next as Theme })} {...SWITCHER_LOOK}>
            <Button value="dark" icon={<DrawnIcon icon={moon} />}>
              {t("settings.dark")}
            </Button>
            <Button value="light" icon={<DrawnIcon icon={sun} />}>
              {t("settings.bright")}
            </Button>
          </Button.Group>
        </Field>
        <Field label={t("settings.accent")} hint={t("settings.accentHint")} layout="inline">
          <AccentPicker value={accent ?? GREEN} onChange={pick} />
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

      {manage && <CallsSection />}

      <footer className="settings">
        <p className="settings__version">
          Specula {version}
          {/* The license asks for this link. A changed version links to its own code. */}
          <Button tone="link" size="sm" className="roomyLink" href={SOURCE} external newTabLabel={t("statusPage.newTab")}>
            {t("settings.source")}
          </Button>
          <Button tone="link" size="sm" className="roomyLink" href={SUPPORT} external newTabLabel={t("statusPage.newTab")}>
            {t("settings.support")}
          </Button>
        </p>
      </footer>
    </div>
  );
}
