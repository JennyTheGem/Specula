import { useTranslation } from "react-i18next";

import { BOT_KINDS, type BotKind } from "../api/sampleDiscord";
import Button from "../components/beyond/primitives/button";

export default function DevDiscord({ onShow }: { onShow: (kind: BotKind) => void }) {
  const { t } = useTranslation();
  return (
    <div className="devPart__buttons">
      {BOT_KINDS.map((kind) => (
        <Button key={kind} size="sm" tone="secondary" onClick={() => onShow(kind)}>
          {t(`dev.bot.${kind}`)}
        </Button>
      ))}
    </div>
  );
}
