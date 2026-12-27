import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import { useTitle } from "../useTitle";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { linkOff } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import PublicPage from "./PublicPage";

/** The same for a page that is off and for a server that is not there. signIn: people with an account may see more. */
export default function NoPage({ signIn }: { signIn?: boolean }) {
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
      {signIn && (
        <div className="stack">
          <p>{t("mapPage.signInHint")}</p>
          <Button tone="secondary" asChild>
            <Link to="/login">{t("login.submit")}</Link>
          </Button>
        </div>
      )}
    </PublicPage>
  );
}
