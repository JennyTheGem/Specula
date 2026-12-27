import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import RelativeTime from "./beyond/primitives/relativeTime";

export default function StateText({ server: { state, since } }: { server: Server }) {
  const { t } = useTranslation();
  if (state === "starting" || state === "stopping") return t(`state.${state}`);
  return (
    <span className={state === "crashed" ? "bad" : undefined}>
      {t(`since.${state}`)} <RelativeTime date={since} />
    </span>
  );
}
