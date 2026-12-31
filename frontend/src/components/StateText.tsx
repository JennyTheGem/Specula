import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import RelativeTime from "./beyond/primitives/relativeTime";

export default function StateText({ server: { state, since, backingUp, restoring } }: { server: Server }) {
  const { t } = useTranslation();
  return (
    <>
      {state === "starting" || state === "stopping" ? (
        t(`state.${state}`)
      ) : (
        <span className={state === "crashed" ? "bad" : undefined}>
          {t(`since.${state}`)} <RelativeTime date={since} />
        </span>
      )}
      {backingUp && `, ${t("backingUp.beside")}`}
      {restoring && `, ${t("restoring.beside")}`}
    </>
  );
}
