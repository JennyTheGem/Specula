import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";

import type { Language } from "../../api/pageTexts";
import { inLanguage } from "../../i18n/inLanguage";
import Button from "../beyond/primitives/button";
import { SWITCHER_LOOK } from "../beyond/primitives/button/groupContext";
import "../../joinSettings.css";

const DEVICES = ["computer", "phone"] as const;

/** A public page drawn smaller, as a computer or a phone shows it. Nothing in it can be pressed. */
export default function PagePreview({ language, controls, children }: { language: Language; controls?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  const [device, setDevice] = useState<(typeof DEVICES)[number]>(() => (window.innerWidth < 720 ? "phone" : "computer"));
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 0, height: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const [outer, page] = [box.current, inner.current];
      if (!outer?.offsetWidth || !page?.offsetWidth) return;
      const scale = outer.offsetWidth / page.offsetWidth;
      setSize({ scale, height: page.offsetHeight * scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    observer.observe(inner.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="joinPreview">
      <div className="joinPreview__head">
        <h3>{t("joinPage.preview")}</h3>
        {controls}
        <Button.Group type="switcher" label={t("joinPage.device")} value={device} onValueChange={(next) => setDevice(next as typeof device)} {...SWITCHER_LOOK}>
          {DEVICES.map((name) => (
            <Button key={name} value={name}>
              {t(`joinPage.${name}`)}
            </Button>
          ))}
        </Button.Group>
      </div>
      <div ref={box} className="joinPreview__box" data-device={device} style={{ blockSize: size.height }}>
        <div ref={inner} className="joinPreview__page" lang={language} inert style={{ transform: `scale(${size.scale})` }}>
          <I18nextProvider i18n={inLanguage(language)}>{children}</I18nextProvider>
        </div>
      </div>
    </div>
  );
}
