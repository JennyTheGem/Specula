import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import Accordion from "../beyond/primitives/accordion";
import ChangeMark from "./ChangeMark";

type Props = {
  value: string;
  title: string;
  /** What the page is for or who can open it, read without unfolding it. */
  note: string;
  changed: boolean;
  wrong: boolean;
  /** This version of Specula does not have it yet: it says so and does not open. */
  missing: boolean;
  children: ReactNode;
};

/** One of the public pages in a server's settings, folded to its name until someone wants it. */
export default function PageFold({ value, title, note, changed, wrong, missing, children }: Props) {
  const { t } = useTranslation();
  return (
    <Accordion.Item
      value={value}
      disabled={missing}
      title={
        <span className="pageFold__title">
          <span>
            {title} <ChangeMark changed={changed} wrong={wrong} />
          </span>
          <span className="meta">{missing ? t("load.notBuilt") : note}</span>
          {(wrong || changed) && <span className="sr-only">{t(wrong ? "setup.invalid" : "settings.server.unsaved")}</span>}
        </span>
      }
    >
      {!missing && children}
    </Accordion.Item>
  );
}
