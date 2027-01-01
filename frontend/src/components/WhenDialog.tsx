import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, type Server } from "../api";
import { chatLines, MAX_MESSAGE, timeText, WAITS } from "../countdown";
import { useServer } from "../store";
import { useLive } from "../useLive";
import { changeWhen, useWhen, type Asked } from "../when";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Skeleton from "./beyond/primitives/skeleton";
import ChatPreview from "./ChatPreview";
import Failed from "./Failed";
import Loading from "./Loading";

const TITLES = { restart: "power.restartTitle", stop: "power.stopTitle", backup: "backups.stopTitle" } as const;
const NOW = { restart: "countdown.restartNow", stop: "countdown.stopNow", backup: "backups.create" } as const;

function Form({ asked, server, busy }: { asked: Asked; server: Server; busy: boolean }) {
  const { t, i18n } = useTranslation();
  const { id, online, onlineKnown } = server;
  const { action, now } = asked;
  const [picked, setPicked] = useState(5 * 60);
  const [message, setMessage] = useState("");
  const { data: announce, failed, again, trying } = useLive(useCallback(() => api.announce(id), [id]), undefined, null);
  const counting = asked.server.countdown !== null;
  const notBuilt = again === undefined;
  const wait = counting || notBuilt ? 0 : picked;

  // It worked after all: the button to try again left with the focus.
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if ((announce || notBuilt) && document.activeElement === document.body) form.current?.querySelector<HTMLElement>(notBuilt ? "button" : "input")?.focus();
  }, [announce, notBuilt]);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    if (wait === 0) {
      changeWhen(asked, { open: false });
      return void now();
    }
    changeWhen(asked, { busy: true });
    const planned = await run(`${id}/countdown`, "plan", () => api.plan(id, action, wait, message), { done: t(`countdown.started.${action}`, { time: timeText(wait, i18n.resolvedLanguage) }), failed: t("countdown.startFailed") });
    // Stays busy while it closes.
    changeWhen(asked, planned ? { open: false } : { busy: false });
  };

  return (
    <form ref={form} className="stack whenForm" onSubmit={submit} noValidate>
      <p>{[online.length ? t("power.online", { count: online.length }) : t(onlineKnown ? "countdown.nobody" : "players.notKnown"), action === "backup" && t("backups.stopHint")].filter(Boolean).join(" ")}</p>
      {counting && <p>{t("countdown.already")}</p>}
      {!counting && !notBuilt && (
        <Field label={t("countdown.when")}>
          <Button.Group type="switcher" tone="field" className="waits" value={String(picked)} onValueChange={(value) => setPicked(Number(value))}>
            {[0, ...WAITS].map((seconds) => (
              <Button key={seconds} value={String(seconds)}>
                {seconds ? timeText(seconds, i18n.resolvedLanguage) : t("countdown.now")}
              </Button>
            ))}
          </Button.Group>
        </Field>
      )}
      {wait > 0 && (
        <>
          <Field label={t("countdown.message")} hint={t("countdown.messageHint")}>
            <Input value={message} maxLength={MAX_MESSAGE} counter autoComplete="off" onChange={(e) => setMessage(e.target.value)} remainingLabel={(count) => t("join.remaining", { count })} />
          </Field>
          <section aria-label={t("countdown.preview")}>
            <h3 className="chatPreview__title">{t("countdown.preview")}</h3>
            {announce ? (
              <ChatPreview language={announce.language} lines={chatLines(announce, action, wait, message)} />
            ) : failed ? (
              <Failed again={again} trying={trying}>
                {t("countdown.previewFailed")}
              </Failed>
            ) : (
              <Loading label={t("countdown.previewLoading")} className="chatPreview">
                {/* Four lines. Three of them wrap, for a backup everywhere, else only where it is narrow. */}
                {[1, 2, 3, 4, 5, 6, 7].map((line) => (
                  <Skeleton key={line} shape="text" className={line > 4 && action !== "backup" ? "chatPreview__narrow" : undefined} />
                ))}
              </Loading>
            )}
          </section>
        </>
      )}
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClick={() => changeWhen(asked, { open: false })}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone={wait ? "primary" : "danger"} status={busy ? "loading" : "idle"}>
          {t(wait ? "countdown.begin" : NOW[action])}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

/** Restart, stop or back up: right away or after a countdown the players can read. askWhen opens it. */
export default function WhenDialog() {
  const { t } = useTranslation();
  const { asked, open, busy } = useWhen();
  const live = useServer(asked?.server.id);
  // A countdown that starts or ends meanwhile changes what the button does. Its own one comes while it is busy.
  const valid = live?.state === "online" && (busy || live.countdown?.until === asked?.server.countdown?.until);

  useEffect(() => {
    if (open && !valid) changeWhen(asked, { open: false });
  }, [asked, open, valid]);
  useEffect(() => () => useWhen.setState({ open: false }), []);

  if (!asked) return null;
  return (
    <Dialog open={open && valid} onClose={() => changeWhen(asked, { open: false })} dismissible={!busy} title={t(TITLES[asked.action], { name: asked.server.name })}>
      <Form asked={asked} server={live ?? asked.server} busy={busy} />
    </Dialog>
  );
}
