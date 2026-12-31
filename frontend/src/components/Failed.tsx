import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { holdFocus } from "../actions";
import type { Again } from "../useLive";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";

/** Something could not be loaded: what, and a button to try again. useLive has both props. Without children it says that Specula could not be reached, and without again that this version cannot do it yet. */
export default function Failed({ again, trying, className, children }: Again & { className?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);

  // It worked: the button leaves with its focus.
  useLayoutEffect(() => {
    const node = root.current;
    return () => {
      if (node?.contains(document.activeElement)) requestAnimationFrame(holdFocus(node));
    };
  }, []);

  return (
    <Alert
      ref={root}
      tone="danger"
      className={className}
      action={
        again && (
          <Button size="sm" tone="secondary" status={trying ? "loading" : "idle"} onClick={again}>
            {t("load.again")}
          </Button>
        )
      }
    >
      {again ? (children ?? t("load.failed")) : t("load.notBuilt")}
    </Alert>
  );
}
