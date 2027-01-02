import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import { happenedAt } from "../clock";
import RelativeTime from "./beyond/primitives/relativeTime";

export default function StateText({ server: { state, since, backingUp, restoring } }: { server: Server }) {
  const { t } = useTranslation();
  // Once for each state, so it never counts backwards.
  const at = useMemo(() => happenedAt(since), [since]);
  return (
    <>
      {state === "starting" || state === "stopping" ? (
        t(`state.${state}`)
      ) : (
        <span className={state === "crashed" ? "bad" : undefined}>
          {t(`since.${state}`)} <RelativeTime date={at} />
        </span>
      )}
      {backingUp && `, ${t("backingUp.beside")}`}
      {restoring && `, ${t("restoring.beside")}`}
    </>
  );
}
