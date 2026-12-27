import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { spanText } from "../banTime";

function Left({ until }: { until: number }) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  return t("bans.left", { time: spanText(until - now, i18n.resolvedLanguage) });
}

/** "2 days left", counting down by itself. Null is a ban without an end. */
export default function TimeLeft({ until }: { until: number | null }) {
  const { t } = useTranslation();
  return until === null ? t("bans.forever") : <Left key={until} until={until} />;
}
