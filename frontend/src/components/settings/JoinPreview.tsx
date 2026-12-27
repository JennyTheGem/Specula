import { useLayoutEffect, useRef, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";

import type { JoinPage, Server } from "../../api";
import type { Language } from "../../api/joinPage";
import { inLanguage } from "../../i18n/inLanguage";
import Button from "../beyond/primitives/button";
import { SWITCHER_LOOK } from "../beyond/primitives/button/groupContext";
import JoinForm, { JoinOutcome, type OpenInvite } from "../JoinForm";
import PublicPage from "../PublicPage";

const DEVICES = ["computer", "phone"] as const;

const LEFT = 5 * 60_000;
const nothing = () => {};

type Props = { page: JoinPage; server: Pick<Server, "name" | "accent">; language: Language; onBroken: (url: string) => void };

/** The real page with sample values, drawn smaller. Nothing in it can be pressed. */
export default function JoinPreview({ page, server, language, onBroken }: Props) {
  const { t } = useTranslation();
  const [device, setDevice] = useState<(typeof DEVICES)[number]>(() => (window.innerWidth < 720 ? "phone" : "computer"));
  const [step, setStep] = useState<"form" | "sent">("form");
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

  const invite: OpenInvite = { status: "open", server: server.name, accent: server.accent, discord: "wanda.w", expiresIn: LEFT, page };
  return (
    <div className="joinPreview">
      <div className="joinPreview__head">
        <h3>{t("joinPage.preview")}</h3>
        <Button.Group type="switcher" label={t("joinPage.step")} value={step} onValueChange={(next) => setStep(next as typeof step)} {...SWITCHER_LOOK}>
          <Button value="form">{t("joinPage.stepForm")}</Button>
          <Button value="sent">{t("joinPage.stepSent")}</Button>
        </Button.Group>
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
          <I18nextProvider i18n={inLanguage(language)}>
            <PublicPage look={page.look} preview onBroken={onBroken}>
              {step === "form" ? <JoinForm preview invite={invite} left={LEFT} onSend={() => Promise.resolve("listed")} onEnd={nothing} /> : <JoinOutcome end="sent" invite={invite} />}
            </PublicPage>
          </I18nextProvider>
        </div>
      </div>
    </div>
  );
}
