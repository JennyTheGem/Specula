import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CALLS, type Call, type Calls } from "../../../../shared/calls.ts";
import { attempt, inTurn } from "../../actions";
import { api } from "../../api";
import { useStore } from "../../store";
import { useLive } from "../../useLive";
import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Skeleton from "../beyond/primitives/skeleton";
import Failed from "../Failed";
import "./calls.css";

const KEY = "calls";
/** What goes out whatever the switches say. */
const ALWAYS = ["names", "discord", "certificate", "docker", "servers"] as const;

/** Every call that leaves the machine: two with a switch, and the rest by name. Overall admins only. */
export default function CallsSection() {
  const { t } = useTranslation();
  const changed = useStore((s) => s.callsChanged);
  const { data, failed, again, trying, put } = useLive(api.calls, String(changed), null);
  /** What was switched and has no answer yet. Each press is an object of its own, so an older answer never takes away a newer press. */
  const [pressed, setPressed] = useState<Partial<Record<Call, { on: boolean }>>>({});

  const change = async (call: Call, on: boolean) => {
    const press = { on };
    setPressed((all) => ({ ...all, [call]: press }));
    const send = async () => put(await api.saveCalls({ [call]: on } satisfies Partial<Calls>));
    await attempt(() => inTurn(KEY, send), { about: `${KEY}/${call}`, failed: t("settings.calls.failed", { name: t(`settings.calls.${call}`) }), again: () => change(call, on) });
    setPressed((all) => (all[call] === press ? { ...all, [call]: undefined } : all));
  };

  return (
    <section className="settings" data-hold aria-labelledby="settings-calls">
      <h2 id="settings-calls" tabIndex={-1}>
        {t("settings.calls.title")}
      </h2>
      <p className="settings__note">{t("settings.calls.note")}</p>
      {failed && <Failed again={again} trying={trying} />}
      {!data && !failed && <span role="status" aria-label={t("settings.calls.loading")} className="sr-only loadingLook" />}
      {(data || !failed) &&
        CALLS.map((call) => (
          <Field key={call} label={t(`settings.calls.${call}`)} hint={t(`settings.calls.${call}Hint`)} layout="inline">
            {data ? <Switch checked={pressed[call]?.on ?? data[call]} onCheckedChange={(on) => void change(call, on)} /> : <Skeleton className="loadingLook callsWait" />}
          </Field>
        ))}
      <h3 className="callsAlways">{t("settings.calls.always")}</h3>
      <dl className="callsList">
        {ALWAYS.map((one) => (
          <div key={one}>
            <dt>{t(`settings.calls.${one}`)}</dt>
            <dd>{t(`settings.calls.${one}Hint`)}</dd>
          </div>
        ))}
      </dl>
      <p className="settings__note callsNone">{t("settings.calls.none")}</p>
    </section>
  );
}
