import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router";

import Button from "./beyond/primitives/button";
import { DialogConfirm } from "./beyond/primitives/dialog";
import StickyBar from "./beyond/primitives/stickyBar";

type Props = {
  /** Something is changed and not saved. */
  changed: boolean;
  busy: boolean;
  onDiscard: () => void;
  /** The id of its form, when the bar stands outside of it. */
  form?: string;
  /** The form's address. The ones below it are its tabs, and moving between them is not leaving. */
  base: string;
  /** Asked at the moment of leaving. False lets everyone go, such as after signing out. */
  holds: () => boolean;
  /** Told while someone who wants to leave is held up, by the question or by a save under way. */
  onHeld?: (held: boolean) => void;
};

/** The foot of a form that is saved as a whole: only there while something is changed, and leaving asks first. */
export default function SaveBar({ changed, busy, onDiscard, form, base, holds, onHeld }: Props) {
  const { t } = useTranslation();
  const blocker = useBlocker(({ nextLocation: { pathname } }) => changed && pathname !== base && !pathname.startsWith(`${base}/`) && holds());

  const held = blocker.state === "blocked";
  useLayoutEffect(() => onHeld?.(held), [held, onHeld]);

  // Saved while the question was open.
  useEffect(() => {
    if (blocker.state === "blocked" && !changed) blocker.proceed();
  }, [blocker, changed]);

  // Where the person is. Plus and minus of a number never take the focus, so a press counts too.
  const at = useRef<Element | null>(null);
  // The bar came up under a finger that is still down: lifting it must not press Save or Discard.
  const finger = useRef({ down: false, ghost: false });
  useEffect(() => {
    const off = new AbortController();
    const on = <Name extends keyof DocumentEventMap>(name: Name, run: (event: DocumentEventMap[Name]) => void) => document.addEventListener(name, run, { capture: true, signal: off.signal });
    const note = ({ target }: Event) => {
      if (target instanceof Element) at.current = target.closest("button") ?? target;
    };
    const lift = () => {
      finger.current.down = false;
    };
    on("focusin", note);
    on("keydown", note);
    on("pointerdown", (event) => {
      note(event);
      finger.current = { down: true, ghost: false };
    });
    on("pointerup", lift);
    on("pointercancel", lift);
    on("click", (event) => {
      // Enter in a field presses Save too, with detail 0.
      if (finger.current.ghost && event.detail && (event.target as Element).closest(".saveBar")) {
        event.preventDefault();
        event.stopPropagation();
      }
      finger.current.ghost = false;
    });
    return () => off.abort();
  }, []);

  useEffect(() => {
    if (!changed) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    finger.current.ghost = finger.current.down;
    // Where the person was before they went to the bar.
    let last = document.activeElement as HTMLElement | null;
    // The bar may have come up right over it. Out of sight it stays there.
    const [bar, here] = [document.querySelector(".saveBar"), at.current].map((one) => one?.getBoundingClientRect());
    if (bar && here && here.bottom > bar.top && here.top < bar.bottom) at.current!.scrollIntoView({ block: "nearest" });
    const keep = ({ target }: FocusEvent) => {
      if (!(target as Element).closest(".saveBar")) last = target as HTMLElement;
    };
    document.addEventListener("focusin", keep);
    return () => {
      window.removeEventListener("beforeunload", ask);
      document.removeEventListener("focusin", keep);
      // The button that had focus went with the bar.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        if (last?.isConnected) last.focus({ preventScroll: true });
        if (document.activeElement === document.body) document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
      });
    };
  }, [changed]);

  return (
    <>
      <span role="status" className="sr-only">
        {changed && t("settings.server.unsaved")}
      </span>
      {changed && (
        <StickyBar className="saveBar" edge="bottom" as="div" surface="solid">
          <p>{t("settings.server.unsaved")}</p>
          <Button tone="secondary" disabled={busy} onClick={onDiscard}>
            {t("settings.server.discard")}
          </Button>
          <Button type="submit" form={form} tone="primary" status={busy ? "loading" : "idle"}>
            {t("accounts.save")}
          </Button>
        </StickyBar>
      )}
      <DialogConfirm
        // A save that is under way may answer it.
        open={held && !busy}
        title={t("settings.server.leaveTitle")}
        description={t("settings.server.leaveHint")}
        confirmLabel={t("settings.server.leave")}
        cancelLabel={t("settings.server.stay")}
        destructive
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </>
  );
}
