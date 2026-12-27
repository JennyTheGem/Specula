import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import { useTitle } from "../useTitle";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { linkOff } from "./beyond/icons/plain";
import PublicPage from "./PublicPage";

/** The same for a page that is off and for a server that is not there. */
export default function NoPage() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useTitle(t("statusPage.missing"));
  useEffect(() => heading.current?.focus(), []);
  return (
    <PublicPage look={DEFAULT_PAGE_LOOK}>
      <div className="outcome">
        <span className="outcome__icon">
          <DrawnIcon icon={linkOff} dashed />
        </span>
        <h1 ref={heading} tabIndex={-1}>
          {t("statusPage.missing")}
        </h1>
        <p>{t("statusPage.missingHint")}</p>
      </div>
    </PublicPage>
  );
}
