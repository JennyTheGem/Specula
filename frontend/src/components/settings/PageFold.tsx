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
  children: ReactNode;
};

/** One of the public pages in a server's settings, folded to its name until someone wants it. */
export default function PageFold({ value, title, note, changed, wrong, children }: Props) {
  const { t } = useTranslation();
  return (
    <Accordion.Item
      value={value}
      title={
        <span className="pageFold__title">
          <span>
            {title} <ChangeMark changed={changed} wrong={wrong} />
          </span>
          <span className="meta">{note}</span>
          {(wrong || changed) && <span className="sr-only">{t(wrong ? "setup.invalid" : "settings.server.unsaved")}</span>}
        </span>
      }
    >
      {children}
    </Accordion.Item>
  );
}
