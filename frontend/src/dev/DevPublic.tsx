import { useTranslation } from "react-i18next";

import { PUBLIC_KINDS, type PublicKind } from "../api/sampleDev";
import Button from "../components/beyond/primitives/button";

export default function DevPublic({ onOpen }: { onOpen: (kind: PublicKind) => void }) {
  const { t } = useTranslation();
  return (
    <div className="devPart__buttons">
      {PUBLIC_KINDS.map((kind) => (
        <Button key={kind} size="sm" tone="secondary" onClick={() => onOpen(kind)}>
          {t(`dev.publicPage.${kind}`)}
        </Button>
      ))}
    </div>
  );
}
