import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useUnencrypted } from "../unencrypted";
import Alert from "./beyond/primitives/alert";
import { announce } from "./beyond/state/announce";

/** Above the fields of a page where someone types a password before they are signed in. fix: for who can change it. */
export default function UnencryptedNote({ fix }: { fix?: boolean }) {
  const { t } = useTranslation();
  const shown = useUnencrypted();
  const said = useRef(false);
  const text = `${t("unencrypted.risk")}${fix ? ` ${t("unencrypted.fix")}` : ""}`;

  // Focus is elsewhere, so nobody would hear it. Once and politely, also when the language changes.
  useEffect(() => {
    if (!shown || said.current) return;
    said.current = true;
    announce(text);
  }, [shown, text]);

  return shown && <Alert tone="warning" role="note">{text}</Alert>;
}
