import { useTranslation } from "react-i18next";

import { useTitle } from "../useTitle";
import type { Again } from "../useLive";
import Spinner from "./beyond/primitives/spinner";
import Failed from "./Failed";
import Gate from "./Gate";
import "./loading.css";

/** Before it is known which page comes, so a skeleton would be a guess. label: what a screen reader hears. */
export function StartingSpinner({ label }: { label: string }) {
  return (
    <div className="starting">
      <Spinner size="lg" delay={150} label={label} />
    </div>
  );
}

/** The very first answer: whether someone is signed in. */
export default function Starting({ failed, ...again }: Again & { failed: boolean }) {
  const { t } = useTranslation();
  useTitle(failed ? t("load.failed") : undefined);
  if (!failed) return <StartingSpinner label={t("load.start")} />;
  return (
    <Gate>
      <h1 tabIndex={-1}>{t("load.failed")}</h1>
      <Failed {...again}>{t("load.failedHint")}</Failed>
    </Gate>
  );
}
