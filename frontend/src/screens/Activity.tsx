import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router";
import { useShallow } from "zustand/react/shallow";

import { shownName } from "../../../shared/mods.ts";
import { attempt } from "../actions";
import { api, type Activity as Entry, type ActivityFilter, type ActivityPage } from "../api";
import { ACTIVITY_GROUPS, KEEP_DAYS, type RoleNow } from "../api/activity";
import { spanText } from "../banTime";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { history } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import EmptyState from "../components/beyond/primitives/emptyState";
import FilterChips from "../components/beyond/primitives/filterChips";
import ListRow from "../components/beyond/primitives/listRow";
import Select, { type SelectOption } from "../components/beyond/primitives/select";
import Skeleton from "../components/beyond/primitives/skeleton";
import Failed from "../components/Failed";
import Loading from "../components/Loading";
import { timeText } from "../countdown";
import { playerPath } from "../playerName";
import { reconnect, useStore } from "../store";
import "./activity.css";

// No id is a star.
const ALL = "*";
// Stands where the player's link goes. No name can hold it.
const SLOT = "\u0000";

/** A sentence for each kind, and what follows its colon. */
function useWords() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const list = (parts: string[]) => new Intl.ListFormat(language).format(parts);
  const when = (at: number) => new Date(at).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
  const roleText = (role: RoleNow) => {
    if (role === "coOwner" || role === "admin") return t(`activity.role.${role}`);
    const on = (["admin", "moderator", "helper"] as const).flatMap((one) => (role[one] ? [t(`activity.role.${one}`, { count: role[one] })] : []));
    return on.length ? list(on) : t("activity.role.none");
  };
  return (entry: Entry): { text: string; more?: ReactNode } => {
    switch (entry.kind) {
      case "signInFailed":
      case "passwordWrong":
      case "codeMissing":
        return { text: t(`activity.did.${entry.kind}`, { count: entry.count ?? 1 }) };
      case "stopped":
      case "diskStopped":
        return { text: t(`activity.did.${entry.kind}`), more: entry.unclean && t("activity.unclean") };
      case "sessionEnded": {
        const { browser, system } = entry;
        return { text: t("activity.did.sessionEnded"), more: browser && system ? t("account.on", { browser, system }) : (browser ?? system ?? t("account.unknown")) };
      }
      case "accountAdded":
        return { text: t("activity.did.accountAdded", { account: entry.account }), more: entry.role && roleText(entry.role) };
      case "accountRemoved":
      case "handedOver":
      case "ownerGiven":
      case "ownerTaken":
      case "twoFactorReset":
        return { text: t(`activity.did.${entry.kind}`, { account: entry.account }) };
      case "ownerGivenUp":
        return { text: t("activity.did.ownerGivenUp") };
      case "accountChanged": {
        const parts = list(entry.parts.map((part) => t(`activity.part.${part}`)));
        return { text: t("activity.did.accountChanged", { account: entry.account }), more: entry.role ? t("activity.partsNow", { parts, role: roleText(entry.role) }) : parts };
      }
      case "countdownPlanned":
        return { text: t(`activity.did.countdownPlanned.${entry.action}`, { time: timeText(entry.seconds, language) }) };
      case "countdownCancelled":
        return { text: t(`activity.did.countdownCancelled.${entry.action}`) };
      case "crashRestart":
        return { text: t(entry.on ? "activity.did.crashRestartOn" : "activity.did.crashRestartOff") };
      case "diskStop":
        return { text: t(entry.on ? "activity.did.diskStopOn" : "activity.did.diskStopOff") };
      case "callSwitched":
        return { text: t(`activity.did.${entry.call}${entry.on ? "On" : "Off"}`) };
      case "maintenanceOn":
      case "maintenanceChanged":
        return { text: t(`activity.did.${entry.kind}`), more: entry.kicked > 0 && t("activity.kickedPlayers", { count: entry.kicked }) };
      case "settingsSaved":
        return { text: t("activity.did.settingsSaved"), more: list(entry.tabs.map((tab) => t(`settings.server.${tab}`))) };
      case "commandSaved":
      case "commandChanged":
      case "commandRemoved":
        return { text: t(`activity.did.${entry.kind}`, { name: entry.name }) };
      case "command":
        return { text: t("activity.did.command"), more: <code>{entry.text}</code> };
      case "banned":
        return { text: entry.lasts ? t("activity.did.bannedFor", { player: SLOT, time: spanText(entry.lasts, language) }) : t("activity.did.banned", { player: SLOT }), more: [entry.discord && t("activity.inDiscord"), entry.reason].filter(Boolean).join(", ") };
      case "kicked":
        return { text: t(`activity.did.${entry.kind}`, { player: SLOT }), more: entry.reason };
      case "unbanned":
      case "banEnded":
      case "listed":
      case "unlisted":
      case "accepted":
      case "declined":
      case "reportClosed":
      case "minecraftNameSet":
      case "deopped":
        return { text: t(`activity.did.${entry.kind}`, { player: SLOT }) };
      case "linkMade":
        return { text: t("activity.did.linkMade"), more: entry.lasts === null ? t(entry.direct ? "activity.linkDirectForever" : "activity.linkAsksForever") : entry.uses === null ? t(entry.direct ? "activity.linkDirectAny" : "activity.linkAsksAny", { time: spanText(entry.lasts, language) }) : t(entry.direct ? "activity.linkDirect" : "activity.linkAsks", { count: entry.uses, time: spanText(entry.lasts, language) }) };
      case "linkEnded":
        return { text: t("activity.did.linkEnded", { account: entry.account }) };
      case "joinedByLink":
        return { text: t("activity.did.joinedByLink", { player: SLOT, account: entry.account }) };
      case "modUploaded":
      case "modReplaced":
      case "modRemoved":
        return { text: t(`activity.did.${entry.kind}`, { file: shownName(entry.file) }) };
      case "modSwitched":
        return { text: t(entry.on ? "activity.did.modOn" : "activity.did.modOff", { file: shownName(entry.file) }) };
      case "backupDeleted":
      case "backupDownloaded":
      case "backupRestored":
      case "restoreFailed":
        return { text: t(`activity.did.${entry.kind}`, { when: when(entry.of) }) };
      default:
        return { text: t(`activity.did.${entry.kind}`) };
    }
  };
}

const Row = memo(function Row({ entry }: { entry: Entry }) {
  const { t, i18n } = useTranslation();
  const { at, by, server } = entry;
  const there = useStore((s) => s.servers.some(({ id }) => id === server?.id));
  const { text, more } = useWords()(entry);
  const [before, after] = text.split(SLOT);
  const moment = new Date(at);
  return (
    <ListRow
      className="activityRow"
      leading={
        <time dateTime={moment.toISOString()} title={moment.toLocaleString(i18n.resolvedLanguage, { dateStyle: "long", timeStyle: "medium" })}>
          {moment.toLocaleTimeString(i18n.resolvedLanguage, { timeStyle: "short" })}
        </time>
      }
      title={typeof by === "object" ? <span className="activityRow__name">{by.name}</span> : t(`activity.${by}`)}
      description={
        <>
          {before}
          {"player" in entry &&
            (there && entry.playerThere ? (
              <Link className="activityRow__link" to={playerPath(server!.id, entry.player)} state={{ toTitle: true }}>
                {entry.player}
              </Link>
            ) : (
              <span className="selectable">{entry.player}</span>
            ))}
          {after}
          {more && (
            <>
              : <span className="activityRow__more selectable">{more}</span>
            </>
          )}
        </>
      }
      meta={
        server &&
        (there ? (
          <Link className="activityRow__link" to={`/servers/${server.id}`} state={{ toTitle: true }}>
            {server.name}
          </Link>
        ) : (
          server.name
        ))
      }
    />
  );
});

/** Goes on at midnight. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), new Date(now).setHours(24, 0, 0, 0) - Date.now());
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}

const dayOf = (at: number) => new Date(at).toDateString();

function Days({ entries }: { entries: Entry[] }) {
  const { t, i18n } = useTranslation();
  const today = new Date(useNow());
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const days = new Map<string, Entry[]>();
  for (const entry of entries) {
    const day = dayOf(entry.at);
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(entry);
  }
  const name = (day: string) => {
    if (day === today.toDateString()) return t("activity.today");
    if (day === yesterday.toDateString()) return t("activity.yesterday");
    const date = new Date(day);
    return date.toLocaleDateString(i18n.resolvedLanguage, { weekday: "long", day: "numeric", month: "long", ...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }) });
  };
  return Array.from(days, ([day, those]) => (
    <section key={day} className="activityDay">
      <h2>{name(day)}</h2>
      <ListRow.Group aria-label={name(day)}>
        {those.map((entry) => (
          <Row key={entry.id} entry={entry} />
        ))}
      </ListRow.Group>
    </section>
  ));
}

/** The log's own columns: time, who, what and the server. */
function LoadingDays({ label }: { label: string }) {
  return (
    <Loading label={label} className="activityList">
      <section className="activityDay">
        <h2>
          <Skeleton shape="text" className="loadingName" />
        </h2>
        <ListRow.Group>
          {Array.from({ length: 8 }, (_, i) => (
            <ListRow key={i} className="activityRow loadingRow" leading={<Skeleton shape="text" />} title={<Skeleton shape="text" />} description={<Skeleton shape="text" />} />
          ))}
        </ListRow.Group>
      </section>
    </Loading>
  );
}

type Shown = ActivityPage & { filter: ActivityFilter };

/** The newest page, then the older ones that are there. When they do not meet there is a gap, so it starts over. */
function joined(old: Shown | null, filter: ActivityFilter, page: ActivityPage): Shown {
  const last = page.entries.at(-1)?.id;
  const at = old?.filter === filter ? old.entries.findIndex((e) => e.id === last) : -1;
  return at === -1 ? { ...page, filter } : { ...page, filter, entries: [...page.entries, ...old!.entries.slice(at + 1)], more: old!.more };
}

/** The list as it was left, so going back does not lose the older pages. In memory, for that one step in the history and that account. */
let left: { key: string; account?: string; shown: Shown } | null = null;

export default function Activity() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const server = params.get("server") || undefined;
  const person = params.get("person") || undefined;
  const asked = (params.get("kind") ?? "").split(",");
  const kinds = ACTIVITY_GROUPS.filter((group) => asked.includes(group)).join();
  const filter = useMemo<ActivityFilter>(() => ({ server, person, groups: kinds ? ACTIVITY_GROUPS.filter((group) => kinds.split(",").includes(group)) : undefined }), [server, person, kinds]);
  const filtered = Boolean(server || person || kinds);

  const names = useStore(useShallow((s) => Object.fromEntries(s.servers.map(({ id, name }) => [` ${id}`, name]))));
  const ready = useStore((s) => s.loaded);
  const lost = useStore((s) => s.lost);
  const connecting = useStore((s) => s.connecting);
  const changed = useStore((s) => s.activityChanged);
  const { key } = useLocation();
  const account = useStore((s) => (s.session?.status === "signedIn" ? s.session.account.id : undefined));
  const [shown, setShown] = useState<Shown | null>(() => (left?.key === key && left.account === account ? { ...left.shown, filter } : null));
  /** The filter whose answer did not come. */
  const [failedFor, setFailedFor] = useState<ActivityFilter | null>(null);
  /** Goes up with each Try again, and whether its answer is still out. */
  const [tries, setTries] = useState(0);
  const [trying, setTrying] = useState(false);
  /** The filter whose older entries are on their way. */
  const [olderFor, setOlderFor] = useState<ActivityFilter | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const filters = useRef<HTMLDivElement>(null);
  const older = useRef<HTMLButtonElement>(null);
  /** A row in sight and where it was, so new ones above do not push it away. */
  const held = useRef<{ row: Element; top: number }>(null);
  /** The browser scrolls whole pixels. What is left over goes into the next step, so it never adds up. */
  const rest = useRef({ scroll: 0, by: 0 });
  /** The row that takes the focus: the first of those that were asked for. */
  const next = useRef<number>(null);

  useEffect(() => {
    if (!ready) return;
    // A newer filter or entry drops the answer to an older one.
    let over = false;
    api.activity(filter).then(
      (page) => {
        if (over) return;
        const row = window.scrollY > 0 && [...(list.current?.querySelectorAll("li") ?? [])].find((one) => one.getBoundingClientRect().bottom > 0);
        held.current = row ? { row, top: row.getBoundingClientRect().top - (rest.current.scroll === window.scrollY ? rest.current.by : 0) } : null;
        setShown((old) => joined(old, filter, page));
        setFailedFor(null);
        setTrying(false);
      },
      () => {
        if (over) return;
        setFailedFor(filter);
        setTrying(false);
      },
    );
    return () => {
      over = true;
    };
  }, [filter, changed, ready, tries]);

  useEffect(() => {
    if (shown?.filter === filter) left = { key, account, shown };
  }, [key, account, shown, filter]);

  useLayoutEffect(() => {
    const stay = held.current;
    held.current = null;
    if (stay?.row.isConnected) {
      const moved = () => stay.row.getBoundingClientRect().top - stay.top;
      window.scrollBy({ top: moved(), behavior: "instant" });
      rest.current = { scroll: window.scrollY, by: moved() };
    }
    const row = next.current === null ? undefined : list.current?.querySelectorAll("li")[next.current];
    next.current = null;
    if (!row || (document.activeElement !== older.current && document.activeElement !== document.body)) return;
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
  }, [shown]);

  const showOlder = async () => {
    const last = shown?.entries.at(-1)?.id;
    if (olderFor === filter || last === undefined) return;
    setOlderFor(filter);
    await attempt(
      async () => {
        const page = await api.activity(filter, last);
        setShown((now) => {
          if (now?.filter !== filter || now.entries.at(-1)?.id !== last) return now;
          next.current = now.entries.length;
          return { ...now, entries: [...now.entries, ...page.entries], more: page.more };
        });
      },
      { failed: t("activity.olderFailed") },
    );
    setOlderFor((now) => (now === filter ? null : now));
  };

  const choose = (key: "server" | "person" | "kind", value: string) =>
    setParams((now) => {
      const next = new URLSearchParams(now);
      if (value && value !== ALL) next.set(key, value);
      else next.delete(key);
      return next;
    });
  const clear = () => {
    setParams({});
    filters.current?.querySelector("button")?.focus();
  };

  const there = Object.entries(names).map(([id, label]) => ({ value: id.slice(1), label }));
  const gone = (shown?.servers ?? []).filter(({ id }) => !there.some(({ value }) => value === id)).map(({ id, name }) => ({ value: id, label: name, hint: t("activity.removed") }));
  const people = (shown?.people ?? []).map(({ id, name, removed, last }, _, all) => {
    // Only the time tells two removed ones with the same name apart.
    const twin = all.some((other) => other.removed && other.id !== id && other.name === name);
    const when = () => new Date(last).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
    return { value: id, label: name, hint: !removed ? undefined : twin ? t("activity.removedLast", { when: when() }) : t("activity.removed") };
  });
  // The closed field says it too, without the time: there is no room. A long name is cut before the word is.
  const picked = ({ label, hint }: SelectOption) =>
    hint ? (
      <span className="activityFilters__picked">
        <span>{label}</span> <span className="activityFilters__hint">{t("activity.removed")}</span>
      </span>
    ) : (
      label
    );
  // One from the address that is not in the log still shows as picked.
  const withPicked = (options: SelectOption[], id?: string) => (id === undefined || options.some(({ value }) => value === id) ? options : [...options, { value: id, label: id }]);
  const current = shown?.filter === filter ? shown : null;
  // Without live data the log is never asked for.
  const dead = lost && !ready;
  const failed = dead || failedFor === filter;
  const empty = current?.entries.length === 0;
  const again = () => {
    setTrying(true);
    setTries((n) => n + 1);
  };

  return (
    <div className="activity">
      <div className="tabHead">
        <p>{t("activity.kept", { days: KEEP_DAYS })}</p>
      </div>
      <div ref={filters} className="activityFilters">
        <Select label={t("nav.pickServer")} value={server ?? ALL} options={[{ value: ALL, label: t("activity.allServers") }, ...withPicked([...there, ...gone], server)]} renderValue={picked} onValueChange={(value) => choose("server", value)} />
        <Select label={t("activity.person")} placeholder={t("activity.person")} value={person ?? ALL} options={[{ value: ALL, label: t("activity.everyone") }, ...(shown ? withPicked(people, person) : [])]} renderValue={picked} onValueChange={(value) => choose("person", value)} />
        <FilterChips label={t("activity.filters")} clearable={false} options={ACTIVITY_GROUPS.map((value) => ({ value, label: t(`activity.group.${value}`) }))} value={kinds ? kinds.split(",") : []} onValueChange={(on) => choose("kind", ACTIVITY_GROUPS.filter((group) => on.includes(group)).join())} />
      </div>
      <span role="status" className="sr-only">
        {empty && t(filtered ? "activity.noMatch" : "activity.nothing")}
      </span>
      {failed && <Failed className="loadingPage" again={dead ? reconnect : again} trying={dead ? connecting : trying} />}
      {!current && !failed && <LoadingDays label={t("activity.loading")} />}
      {empty && (filtered ? <EmptyState icon={<DrawnIcon icon={history} dashed />} title={t("activity.noMatch")} action={<Button tone="secondary" onClick={clear}>{t("activity.clear")}</Button>} /> : <p className="pane__empty">{t("activity.nothing")}</p>)}
      {current && !empty && (
        <div ref={list} className="activityList">
          <Days entries={current.entries} />
          {current.more && (
            <Button ref={older} className="activityList__older" tone="secondary" status={olderFor === filter ? "loading" : "idle"} onClick={() => void showOlder()}>
              {t("activity.older")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
