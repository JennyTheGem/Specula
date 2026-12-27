import { useEffect, useLayoutEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { attempt, copy, holdFocus } from "../../actions";
import { api, type OpenSession } from "../../api";
import { signOut, useStore } from "../../store";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { copy as copyIcon, logout } from "../beyond/icons/plain";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import ContextMenu from "../beyond/primitives/contextMenu";
import { confirm } from "../beyond/primitives/dialog";
import ListRow from "../beyond/primitives/listRow";
import RelativeTime from "../beyond/primitives/relativeTime";
import Skeleton from "../beyond/primitives/skeleton";

function SessionRow({ session: { browser, system, address, signedInAt, usedAt, current }, onEnd }: { session: OpenSession; onEnd: (from: Element, name: string) => void }) {
  const { t, i18n } = useTranslation();
  const about = useId();
  const name = browser && system ? t("account.on", { browser, system }) : (browser ?? system ?? t("account.unknown"));
  const when = new Date(signedInAt).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
  return (
    <ContextMenu
      label={name}
      items={(row) => [
        { id: "end", label: t("account.end"), icon: <DrawnIcon icon={logout} />, onSelect: () => onEnd(row, name) },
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
          <Button size="sm" tone="secondary" aria-label={t("account.endName", { name })} aria-describedby={about} onClick={(event) => onEnd(event.currentTarget, name)}>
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
  const ending = useRef(new Set<string>());
  /** Brings lost focus back once a row that was ended here has left. */
  const leaving = useRef<() => void>(null);
  /** The same, for the list that is about to be drawn. */
  const redrawn = useRef<() => void>(null);
  const [sessions, setSessions] = useState<OpenSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const changed = useStore((s) => s.sessionsChanged);

  useEffect(() => {
    // A newer change drops the answer to an older one.
    let over = false;
    api.sessions().then(
      (all) => {
        if (over) return;
        // The row with focus may be gone, ended here or elsewhere.
        const focused = document.activeElement;
        redrawn.current = leaving.current ?? (focused && list.current?.contains(focused) ? holdFocus(focused) : null);
        leaving.current = null;
        setSessions(all);
        setFailed(false);
      },
      () => over || setFailed(true),
    );
    return () => {
      over = true;
    };
  }, [changed]);

  // Once the rows are really gone: a frame can come before they are.
  useLayoutEffect(() => {
    redrawn.current?.();
    redrawn.current = null;
  }, [sessions]);

  const end = async (from: Element, { id, current }: OpenSession, name: string) => {
    if (current) return void attempt(signOut);
    if (ending.current.has(id)) return;
    ending.current.add(id);
    leaving.current = holdFocus(from);
    if (!(await attempt(() => api.endSession(id), { done: t("account.ended", { name }) }))) leaving.current = null;
    ending.current.delete(id);
  };

  const others = sessions?.filter((s) => !s.current).length ?? 0;
  const endOthers = async () => {
    const sure = await confirm({
      title: t("account.endOthersTitle"),
      description: t("account.endOthersHint", { count: others }),
      confirmLabel: t("account.end"),
      cancelLabel: t("power.cancel"),
    });
    if (sure) await attempt(() => api.endOtherSessions(), { done: t("account.othersEnded") });
  };

  return (
    <section className="settings sessions" aria-labelledby={heading}>
      <h2 id={heading} tabIndex={-1}>
        {t("account.sessions")}
      </h2>
      {failed && <Alert tone="danger">{t("login.failed")}</Alert>}
      {!sessions && !failed && <Skeleton role="status" aria-hidden={false} aria-label={t("account.loading")} />}
      {sessions && (
        <>
          <ListRow.Group ref={list} aria-labelledby={heading}>
            {sessions.map((session) => (
              <SessionRow key={session.id} session={session} onEnd={(from, name) => void end(from, session, name)} />
            ))}
          </ListRow.Group>
          <div className="sessions__foot">
            <Button tone="secondary" icon={<DrawnIcon icon={logout} dashed={others === 0} />} disabled={others === 0} focusableWhenDisabled aria-describedby={others === 0 ? why : undefined} onClick={() => void endOthers()}>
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
