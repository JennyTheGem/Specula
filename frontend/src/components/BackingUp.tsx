import { useTranslation } from "react-i18next";

import Spinner from "./beyond/primitives/spinner";

/** Stays on the page while empty, so a screen reader hears the line appear. */
export default function BackingUp({ active }: { active: boolean }) {
  const { t } = useTranslation();
  return (
    <p role="status" className="backingUp">
      {active && (
        <>
          <Spinner size="sm" label="" delay={0} />
          {t("backingUp.label")}
        </>
      )}
    </p>
  );
}
