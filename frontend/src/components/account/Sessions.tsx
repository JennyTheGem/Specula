import { useCallback, useEffect, useLayoutEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { copy, holdFocus, run } from "../../actions";
import { api, type OpenSession } from "../../api";
import { signOut, useRunning, useStore, type Running } from "../../store";
import { useLive } from "../../useLive";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { copy as copyIcon, logout } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";
import ContextMenu from "../beyond/primitives/contextMenu";
import { confirm } from "../beyond/primitives/dialog";
import ListRow from "../beyond/primitives/listRow";
import RelativeTime from "../beyond/primitives/relativeTime";
import Skeleton from "../beyond/primitives/skeleton";
import Failed from "../Failed";
import Loading, { LoadingRows } from "../Loading";

/** One key for all others, one for each row. */
const OTHERS = "sessions/others";
const keyOf = ({ id }: OpenSession) => `sessions/${id}`;

type RowProps = { session: OpenSession; mine?: Running; others?: Running; onEnd: (from: Element, name: string) => void };

function SessionRow({ session: { browser, system, address, signedInAt, usedAt, current }, mine, others, onEnd }: RowProps) {
  const { t, i18n } = useTranslation();
  const about = useId();
  const name = browser && system ? t("account.on", { browser, system }) : (browser ?? system ?? t("account.unknown"));
  const when = new Date(signedInAt).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
  // All others are being ended, this one among them.
  const taken = !current && !mine && Boolean(others?.late);
  return (
    <ContextMenu
      label={name}
      items={(row) => [
        { id: "end", label: t("account.end"), icon: <DrawnIcon icon={logout} />, disabled: Boolean(mine) || taken, onSelect: () => onEnd(row, name) },
        { id: "copy", label: t("menu.copyAddress"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(address) },
      ]}
    >
      <ListRow
        title={name}
        description={
          <span id={about}>
            {current ? (
              t("account.here")
            ) : (
              <>
                {t("account.used")} <RelativeTime date={usedAt} />
              </>
            )}
            <br />
            {t("account.since", { when })} <span className="selectable">{address}</span>
          </span>
        }
        showActions="always"
        actionsLabel={name}
        actions={
          // Two rows can have the same name, the text beside it tells them apart.
          <Button size="sm" tone="secondary" aria-label={t("account.endName", { name })} aria-describedby={about} status={mine ? "loading" : "idle"} disabled={taken} focusableWhenDisabled onClick={(event) => onEnd(event.currentTarget, name)}>
            {t("account.end")}
          </Button>
        }
      />
    </ContextMenu>
  );
}

/** Every place the own account is signed in, this one first. */
export default function Sessions() {
  const { t } = useTranslation();
  const heading = useId();
  const why = useId();
  const list = useRef<HTMLUListElement>(null);
  /** Brings lost focus back once a row that was ended here has left. */
  const leaving = useRef<() => void>(null);
  /** The same, for the list that is about to be drawn. */
  const redrawn = useRef<() => void>(null);
  /** The list as it is now, for what an answer takes out of it. */
  const latest = useRef<OpenSession[]>(undefined);
  const running = useRunning();
  const changed = useStore((s) => s.sessionsChanged);

  /** The row with focus may be gone once the list is drawn anew, ended here or elsewhere. */
  const keepFocus = useCallback(() => {
    const focused = document.activeElement;
    // Never back to nothing: two answers can come before the list is drawn once.
    redrawn.current = leaving.current ?? (focused && list.current?.contains(focused) ? holdFocus(focused) : redrawn.current);
    leaving.current = null;
  }, []);
  const ask = useCallback(async () => {
    const all = await api.sessions();
    keepFocus();
    return all;
  }, [keepFocus]);
  const { data: sessions, failed, again, trying, put } = useLive(ask, String(changed), null);

  useEffect(() => {
    latest.current = sessions;
  }, [sessions]);

  // Once the rows are really gone: a frame can come before they are. And again a frame later, for a menu that gives its focus back to a row that left.
  useLayoutEffect(() => {
    const hold = redrawn.current;
    redrawn.current = null;
    if (!hold) return;
    hold();
    requestAnimationFrame(hold);
  }, [sessions]);

  /** What the backend ended leaves with its answer, the list it sends comes later. */
  const drop = (keep: (session: OpenSession) => boolean) => {
    if (!latest.current) return;
    keepFocus();
    latest.current = latest.current.filter(keep);
    put(latest.current);
  };

  const end = async (from: Element, session: OpenSession, name: string) => {
    const { id, current } = session;
    const key = keyOf(session);
    // A second press must not forget where the focus of the first one goes.
    if (Object.hasOwn(useStore.getState().running, key)) return;
    const failedText = t("account.endFailed", { name });
    if (current) return void (await run(key, "end", signOut, { failed: failedText }));
    leaving.current = holdFocus(from);
    const work = async () => {
      try {
        await api.endSession(id);
      } catch (error) {
        // Ended elsewhere meanwhile: then it is as wanted.
        const all = await api.sessions().catch(() => null);
        if (all?.some((one) => one.id === id) !== false) throw error;
      }
      drop((one) => one.id !== id);
    };
    if (!(await run(key, "end", work, { done: t("account.ended", { name }), failed: failedText }))) leaving.current = null;
  };

  const others = sessions?.filter((s) => !s.current).length ?? 0;
  const endingOthers = running(OTHERS);
  const endOthers = async () => {
    if (endingOthers) return;
    const sure = await confirm({
      title: t("account.endOthersTitle"),
      description: t("account.endOthersHint", { count: others }),
      confirmLabel: t("account.end"),
      cancelLabel: t("power.cancel"),
    });
    if (!sure) return;
    const work = async () => {
      await api.endOtherSessions();
      drop((one) => one.current);
    };
    await run(OTHERS, "end", work, { done: t("account.othersEnded"), failed: t("account.endOthersFailed") });
  };

  return (
    <section className="settings sessions" aria-labelledby={heading}>
      <h2 id={heading} tabIndex={-1}>
        {t("account.sessions")}
      </h2>
      {failed && <Failed again={again} trying={trying} />}
      {!sessions && !failed && (
        <Loading label={t("account.loading")} className="sessions">
          <LoadingRows count={3} lines={3} face="none" className="" />
          <div className="sessions__foot">
            <Skeleton className="loadingControl loadingName" />
          </div>
        </Loading>
      )}
      {sessions && (
        <>
          <ListRow.Group ref={list} aria-labelledby={heading}>
            {sessions.map((session) => (
              <SessionRow key={session.id} session={session} mine={running(keyOf(session))} others={endingOthers} onEnd={(from, name) => void end(from, session, name)} />
            ))}
          </ListRow.Group>
          <div className="sessions__foot">
            <Button tone="secondary" icon={<DrawnIcon icon={logout} dashed={others === 0} />} status={endingOthers ? "loading" : "idle"} disabled={others === 0} focusableWhenDisabled aria-describedby={others === 0 ? why : undefined} onClick={() => void endOthers()}>
              {t("account.endOthers")}
            </Button>
            {others === 0 && (
              <p id={why} className="meta">
                {t("account.onlyHere")}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
