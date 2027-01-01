import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { JoinPage, Server } from "../../api";
import type { Language } from "../../api/pageTexts";
import AnswerView from "../AnswerView";
import Button from "../beyond/primitives/button";
import { SWITCHER_LOOK } from "../beyond/primitives/button/groupContext";
import JoinForm, { JoinOutcome, type OpenInvite } from "../JoinForm";
import PublicPage from "../PublicPage";
import PagePreview from "./PagePreview";

const LEFT = 5 * 60_000;
const nothing = () => {};

/** byLink: as someone from an invite link of the team sees it, else as someone from Discord. */
type Props = { byLink: boolean; page: JoinPage; server: Pick<Server, "name" | "accent" | "icon">; language: Language };

/** The real page with sample values. */
export default function JoinPreview({ byLink, page, server, language }: Props) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"form" | "sent">("form");
  const invite: OpenInvite = { status: "open", server: server.name, accent: server.accent, icon: server.icon, discord: byLink ? null : "wanda.w", player: null, direct: false, expiresIn: LEFT, page };
  return (
    <PagePreview
      language={language}
      controls={
        <Button.Group type="switcher" label={t("joinPage.step")} value={step} onValueChange={(next) => setStep(next as typeof step)} {...SWITCHER_LOOK}>
          <Button value="form">{t("joinPage.stepForm")}</Button>
          <Button value="sent">{t("joinPage.stepSent")}</Button>
        </Button.Group>
      }
    >
      <PublicPage look={page.look} preview>
        {step === "form" ? (
          <JoinForm preview invite={invite} left={LEFT} onSend={() => Promise.resolve("listed")} onEnd={nothing} />
        ) : byLink ? (
          <AnswerView preview answer={{ status: "waiting", server: server.name, accent: server.accent, icon: server.icon, look: page.look, player: "Waldkauz", sent: { en: page.texts.en.sent, de: page.texts.de.sent } }} />
        ) : (
          <JoinOutcome end="sent" invite={invite} />
        )}
      </PublicPage>
    </PagePreview>
  );
}
