import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useShallow } from "zustand/react/shallow";

import { can } from "../access";
import { copy, instant, isStopped, playerKey, run } from "../actions";
import { api, ApiError, type JoinRequest, type PlayerInfo, type Report, type Server } from "../api";
import { spanText } from "../banTime";
import i18n from "../i18n";
import { answered, listed } from "../joinRequests";
import { mayJoin, onlyAsOperator, openTo } from "../maintenance";
import { deopLock, operatorOn } from "../operators";
import { isPlayerName, isServerName, MAX_REASON, playerPath, samePlayer } from "../playerName";
import { isUnsure, mayHaveWorked } from "../problem";
import { accountId, accountNow, useCan, useRunning, useServer, useStore } from "../store";
import { askBan, askSure } from "../sure";
import type { IconDrawing } from "./beyond/icons/drawing";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { block, check, close, copy as copyIcon, shieldUser, undo, user, userAdd, userRemove } from "./beyond/icons/plain";
import { confirm, prompt } from "./beyond/primitives/dialog";
import type { MenuEntry } from "./beyond/primitives/dropdownMenu";

/** off: not possible right now, why says the reason when the page does not. runs: it is on its way. */
export type Act = { id: string; label: string; icon: IconDrawing; off?: boolean; why?: string; runs?: boolean; danger?: boolean; run: (from: Element) => void };

const entry = ({ id, label, icon, off, why, runs, danger, run }: Act, row: Element): MenuEntry => ({
  id,
  label,
  content: why ? <>{label}<span className="serverList__why">{why}</span></> : undefined,
  icon: <DrawnIcon icon={icon} dashed={off || runs} />,
  disabled: off || runs,
  tone: danger ? "danger" : undefined,
  onSelect: () => run(row),
});

function useOpenEntry(serverId: string) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (name: string): MenuEntry => ({ id: "open", label: t("menu.openPlayer"), icon: <DrawnIcon icon={user} />, onSelect: () => void navigate(playerPath(serverId, name), { state: { toTitle: true } }) });
}

/** What was pressed leaves at once and something else takes its place under the pointer: the second click of a double click is not meant for that. */
export const onlyOnce = (event: MouseEvent) => {
  if (event.detail < 2) return;
  event.preventDefault();
  event.stopPropagation();
};

type Problem = `players.problem.${"wait" | "noLine" | "notTaken" | "full" | "bansFull" | "banned" | "offline" | "serverOff" | "twoOnline" | "badName" | "noRight" | "notSeen" | "noServer"}` | "operators.notTaken" | "operators.whenOff" | "operators.onlyId" | "servers.removeBusy" | "account.mojangDown";
/** Why the backend did not do it, and what helps. */
const PROBLEMS = new Map<unknown, Problem>([
  ["wait", "players.problem.wait"],
  ["noLine", "players.problem.noLine"],
  ["notTaken", "players.problem.notTaken"],
  ["banned", "players.problem.banned"],
  ["offline", "players.problem.offline"],
  ["busy", "servers.removeBusy"],
  // For a command: too many others wait.
  ["full", "servers.removeBusy"],
  ["mojangDown", "account.mojangDown"],
  ["forbidden", "players.problem.noRight"],
]);
const FOR_WHITELIST = new Map<unknown, Problem>([["full", "players.problem.full"]]);
const FOR_BANS = new Map<unknown, Problem>([
  ["full", "players.problem.bansFull"],
  // Mojang does not know it, such as .Steve, and nobody had it on this server.
  ["invalid", "players.problem.notSeen"],
  ["unknown", "players.problem.noServer"],
]);
const FOR_KICK = new Map<unknown, Problem>([
  ["invalid", "players.problem.badName"],
  ["unknown", "players.problem.noServer"],
]);
const FOR_DEOP = new Map<unknown, Problem>([
  ["notTaken", "operators.notTaken"],
  ["unknown", "players.problem.noServer"],
]);
/** Who is shown by an id has a name that the server's commands cannot take. */
const FOR_DEOP_BY_ID = new Map(FOR_DEOP).set("notTaken", "operators.onlyId");
/** Another operator is shown by an id and can have the same name: /deop could hit that one. */
const FOR_DEOP_OF_TWO = new Map(FOR_DEOP).set("notTaken", "operators.whenOff");
/** text: what did not happen. own: what a reason means there. */
const refused = (text: string, name: string, server = "", own?: Map<unknown, Problem>) => (error: unknown) => {
  const code = error instanceof ApiError && error.code;
  if (code === "noSuchPlayer") return i18n.t("account.playerUnknown", { name });
  if (isUnsure(error)) return i18n.t("players.problem.lost", { name });
  const problem = own?.get(code) ?? PROBLEMS.get(code);
  return problem ? `${text}. ${i18n.t(problem, { name: server })}` : text;
};
const hopeless = (error: unknown) => error instanceof ApiError && ["noSuchPlayer", "unknown", "invalid", "forbidden", "banned", "offline"].includes(error.code);

/** What a list of the server calls the player of a page, null when they are not on it. */
export const calledIn = ({ name, as }: Pick<PlayerInfo, "name" | "as">, list: keyof NonNullable<PlayerInfo["as"]>) => (as?.[list] === undefined ? name : as[list]);

/** In ms. An answer takes 30 seconds at most, so two bans whose ends are further apart are not the same. */
const SAME_END = 60_000;

/** What can be done with a player. Every list opens the same menu, the player's page has the same as buttons. */
export function usePlayer(server: Server) {
  const { id, state, online, whitelist, banned, discordNames, discordBans, maintenance } = server;
  const { t } = useTranslation();
  const allowed = useCan(id)("players");
  const open = useOpenEntry(id);
  const running = useRunning();

  /** The kick or ban that runs for a player. */
  const runs = (name: string) => running(`${id}/${playerKey(name)}`);
  /** For the button of an act: it shows what it does, and waits while something else runs for this player. */
  const looks = (name: string, act: string, off = false) => {
    const now = runs(name);
    const own = now?.act === act;
    return { status: own ? ("loading" as const) : ("idle" as const), disabled: off || Boolean(now?.late && !own), focusableWhenDisabled: true };
  };

  /** What a kick says when it is refused. Without an answer they can be out already, and back: then somebody looks first. The same when Specula itself failed, which can be after the kick. */
  const kickRefused = (name: string) => {
    const isOpen = (error: unknown) => isUnsure(error) || (error instanceof ApiError && error.code === "failed");
    const text = t("players.kickFailed", { name });
    const say = refused(text, name, server.name, FOR_KICK);
    const seen = (error: unknown): Problem | undefined => {
      const now = useStore.getState().real.find((one) => one.id === id);
      if (!now || !(error instanceof ApiError)) return undefined;
      if (error.code === "offline" && isStopped(now)) return "players.problem.serverOff";
      // Without Mojang Alex and alex can both play.
      return error.code === "notTaken" && now.online.filter((p) => samePlayer(p.name, name)).length > 1 ? "players.problem.twoOnline" : undefined;
    };
    return {
      failed: (error: unknown) => {
        if (isOpen(error)) return t("players.problem.lost", { name });
        const why = seen(error);
        return why ? `${text}. ${i18n.t(why, { name: server.name })}` : say(error);
      },
      hopeless: (error: unknown) => seen(error) !== undefined || isOpen(error) || hopeless(error),
    };
  };

  const kick = async (from: Element, name: string) => {
    const reason = await prompt({
      title: t("players.kickTitle", { name }),
      description: maintenance ? t("maintenance.kickOne", { who: t(`maintenance.who.${openTo(maintenance.always)}`) }) : t("players.kickHint"),
      label: t("players.reason"),
      submitLabel: t("players.kick"),
      cancelLabel: t("power.cancel"),
      required: false,
      inputProps: { maxLength: MAX_REASON },
    });
    if (reason === null) return;
    const send = (row?: Element): Promise<boolean> => run(`${id}/${playerKey(name)}`, "kick", () => api.kick(id, name, reason.trim()), { done: t("players.kicked", { name }), ...kickRefused(name), again: () => send() }, row);
    await send(from);
  };

  /** While the server is off nobody has to confirm a change: one that is not taken then means that its list cannot be read. Each try looks anew. */
  const watchOff = (work: () => Promise<void>) => {
    const isOff = () => useStore.getState().real.some((one) => one.id === id && isStopped(one));
    let wasOff = false;
    const send = () => {
      wasOff = isOff();
      return work();
    };
    return { send, unread: (error: unknown) => wasOff && isOff() && error instanceof ApiError && error.code === "notTaken" };
  };

  /** What a ban or unban says when it is refused. */
  const banRefused = (text: string, name: string, work: () => Promise<void>) => {
    const { send, unread } = watchOff(work);
    const say = refused(text, name, server.name, FOR_BANS);
    return { send, failed: (error: unknown) => (unread(error) ? `${text}. ${i18n.t("players.problem.bansUnread", { name: server.name })}` : say(error)), hopeless: (error: unknown) => unread(error) || hopeless(error) };
  };

  const ban = async (from: Element, name: string, page?: PlayerInfo) => {
    const known = discordOf(name);
    // Someone else can have this name in Discord, and below on the list.
    const person = page && page.discord !== known ? undefined : known;
    const answer = await askBan({ name, ...(person && discordBans && { discord: { name: person, server: discordBans } }) });
    if (!answer) return;
    const { reason, lasts, inDiscord } = answer;
    const done = lasts === null ? t("players.bannedDone", { name }) : t("bans.done", { name, time: spanText(lasts, i18n.resolvedLanguage) });
    const work = async () => {
      try {
        await (page ? api.ban(id, name, reason.trim(), lasts, inDiscord, true) : api.ban(id, name, reason.trim(), lasts, inDiscord));
      } catch (error) {
        // Only the answer got lost, when the ban is there. Someone else's can end at another time.
        const now = useStore.getState().real.find((one) => one.id === id)?.banned.find((one) => samePlayer(one.player, name));
        const isMine = now && (now.until === null || lasts === null ? now.until === lasts : Math.abs(now.until - Date.now() - lasts) < SAME_END);
        if (!isUnsure(error) || !isMine || page?.as?.banned === null) throw error;
      }
    };
    const { send: once, ...refusal } = banRefused(t("players.banFailed", { name }), name, work);
    // Again keeps the reason that was typed.
    const send = (row?: Element): Promise<boolean> => run(`${id}/${playerKey(name)}`, "ban", once, { done, ...refusal, again: () => send() }, row);
    await send(from);
  };

  /** as: what the list calls them, when that is another name. */
  const unban = (from: Element, name: string, as = name) =>
    void instant(
      id,
      {
        key: playerKey(name),
        apply: ({ banned: now }) => (now.some((ban) => samePlayer(ban.player, as)) ? { banned: now.filter((ban) => !samePlayer(ban.player, as)) } : null),
        done: t(banned.some((ban) => samePlayer(ban.player, as) && ban.discord === "done") ? "bans.unbannedBoth" : "players.unbanned", { name }),
        ...banRefused(t("players.unbanFailed", { name }), name, () => api.unban(id, as)),
      },
      from,
    );

  /** back: for Undo. then: once it worked, also by Try again. page: from their page. */
  const allow = (name: string, { back, then, page }: { back?: boolean; then?: () => void; page?: PlayerInfo } = {}) =>
    void instant(id, {
      key: playerKey(name),
      // Is someone else there under this name, only the answer says whether it worked.
      apply: (now) => (page?.as?.whitelist === null ? {} : now.whitelist.some((other) => samePlayer(other, name)) && !now.requests.some((request) => samePlayer(request.name, name)) ? null : listed(now, name)),
      send: () => (page ? api.allow(id, name, false, true) : api.allow(id, name, back)),
      done: () => {
        then?.();
        // As Mojang writes it.
        const real = useStore.getState().real.find((one) => one.id === id)?.whitelist;
        return t("players.added", { name: real?.find((other) => samePlayer(other, name)) ?? name });
      },
      failed: refused(t("players.addFailed", { name }), name, server.name, FOR_WHITELIST),
      hopeless,
    });

  const remove = (from: Element, name: string, as = name) =>
    void instant(
      id,
      {
        key: playerKey(name),
        apply: ({ whitelist: now }) => (now.some((other) => samePlayer(other, as)) ? { whitelist: now.filter((other) => !samePlayer(other, as)) } : null),
        send: () => api.disallow(id, as),
        done: t("players.removed", { name }),
        failed: refused(t("players.removeFailed", { name }), name, server.name, FOR_WHITELIST),
        hopeless,
        // An id, or the name of a Bedrock player: the backend takes neither.
        undo: isPlayerName(as) ? () => allow(as, { back: true }) : undefined,
      },
      from,
    );

  const deop = async (from: Element, name: string, as = name): Promise<void> => {
    const key = `${id}/${playerKey(name)}`;
    const now = () => useStore.getState().real.find((one) => one.id === id);
    const still = t("operators.failed", { name });
    const lock = () => {
      const there = now();
      return there ? deopLock(there) : null;
    };
    let out = false;
    if (maintenance?.always.operators) {
      const [by, page] = [accountId(), location.pathname];
      const read = async () => {
        const rules = await api.maintenance(id);
        const server = now();
        out = Boolean(server?.maintenance && onlyAsOperator(rules, server.banned, as) && !mayJoin({ ...rules, operators: [] }, server.banned, name));
      };
      if (!(await run(key, "deop", read, { failed: () => lock() ?? still, again: () => deop(from, name, as) }))) return;
      // It asks only where it was pressed.
      if (accountId() !== by || location.pathname !== page) return;
    }
    const sure = await confirm({
      title: t("operators.takeTitle", { name }),
      description: [t("operators.takeHint"), out && t("operators.maintenance", { name })].filter(Boolean).join(" "),
      confirmLabel: t("operators.submit"),
      cancelLabel: t("power.cancel"),
    });
    if (!sure) return;
    let before: string[] = [];
    const { send: once, unread } = watchOff(async () => {
      before = now()?.operators ?? [];
      try {
        await api.deop(id, as);
      } catch (error) {
        // It is so anyway: only the answer got lost, or someone else did it. A new name there can be theirs, so far shown by an id.
        const server = now();
        if (!server || !can(accountNow(), id, "manage") || operatorOn([server], as).length || server.operators.some((one) => !before.includes(one))) throw error;
      }
    });
    const ofTwo = () => isServerName(as) && before.some((one) => !isServerName(one));
    const failed = (error: unknown) => {
      if (unread(error)) return `${still}. ${t("operators.unread", { name: server.name })}`;
      const say = refused(still, name, server.name, ofTwo() ? FOR_DEOP_OF_TWO : isServerName(as) ? FOR_DEOP : FOR_DEOP_BY_ID);
      return (hopeless(error) ? null : lock()) ?? say(error);
    };
    // Once they are gone the other one is shown by this name, and a second try would hit that one.
    const noUse = (error: unknown) => unread(error) || ofTwo() || hopeless(error);
    const send = (row?: Element): Promise<boolean> => run(key, "deop", once, { done: t("operators.done", { name }), failed, hopeless: noUse, again: () => send() }, row);
    await send(from);
  };

  // Unknown for a player who was added by hand.
  const discordOf = (name: string) => discordNames.find((d) => samePlayer(d.player, name))?.discord;

  /** Null for someone who is no operator. Only who manages the server gets to know who is one. */
  const deopAct = (name: string, as = name): Act | null => {
    if (!operatorOn([server], as).length) return null;
    const now = runs(name);
    const mine = now?.act === "deop";
    const why = mine ? undefined : (deopLock(server) ?? undefined);
    return { id: "deop", label: t("operators.take"), icon: shieldUser, runs: mine, off: why !== undefined || Boolean(now?.late && !mine), why, run: (from) => void deop(from, name, as) };
  };

  /** Whitelist, kick, ban, always in this order. */
  const acts = (name: string, page?: PlayerInfo): [Act, Act, Act] => {
    const [listedAs, bannedAs] = page ? [calledIn(page, "whitelist"), calledIn(page, "banned")] : [name, name];
    const out = bannedAs !== null && banned.some((ban) => samePlayer(ban.player, bannedAs));
    const now = runs(name);
    const act = (one: Act): Act => ({ ...one, runs: now?.act === one.id, off: one.off || Boolean(now?.late && now.act !== one.id) });
    return [
      listedAs !== null && whitelist.some((other) => samePlayer(other, listedAs))
        ? act({ id: "remove", label: t("menu.disallow"), icon: close, run: (from) => remove(from, name, listedAs) })
        : act({ id: "allow", label: t("menu.allow"), icon: userAdd, off: out, run: () => allow(name, { page }) }),
      act({ id: "kick", label: t("players.kick"), icon: userRemove, off: state !== "online" || !online.some((p) => samePlayer(p.name, name)), run: (from) => void kick(from, name) }),
      act(out ? { id: "unban", label: t("players.unban"), icon: undo, run: (from) => unban(from, name, bannedAs) } : { id: "ban", label: t("players.ban"), icon: block, danger: true, off: !isServerName(name), why: isServerName(name) ? undefined : t("players.problem.onlyId"), run: (from) => void ban(from, name, page) }),
    ];
  };

  const menu = (name: string) => (row: Element): MenuEntry[] => {
    const discord = discordOf(name);
    const [list, ...out] = acts(name);
    const operator = deopAct(name);
    return [
      open(name),
      { id: "copy", label: t("menu.copyName"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(name) },
      { id: "discord", label: t("menu.copyDiscord"), icon: <DrawnIcon icon={copyIcon} dashed={!discord} />, disabled: !discord, onSelect: () => discord && copy(discord) },
      entry(list, row),
      ...(operator ? [entry(operator, row)] : []),
      { type: "divider", id: "out" },
      ...out.map((act) => entry(act, row)),
    ];
  };

  return { allowed, runs, looks, kick, ban, unban, allow, remove, deop, deopAct, acts, menu, discordOf };
}

/** The names of the servers they are on right now. */
const playsOn = (servers: Server[], name: string) => servers.filter(({ online }) => online.some((p) => samePlayer(p.name, name))).map((server) => server.name);

/** What is left when forgetting finds nothing: a ban, or being an operator in the game, on any server. */
function leftOf(servers: Server[], name: string) {
  if (!operatorOn(servers, name).length) return "onlyBan";
  return servers.some(({ banned }) => banned.some((ban) => samePlayer(ban.player, name))) ? "onlyBanAndOperator" : "onlyOperator";
}

/** Deletes what Specula keeps about a player, on every server. Only for the player's own page. onlyBan: there is nothing to delete now. onDone: it worked. */
export function useForget(serverId: string, name: string, onlyBan: boolean, onDone: () => void) {
  const { t, i18n } = useTranslation();
  const allowed = useCan()("manage");
  const on = useStore(useShallow((s) => playsOn(s.servers, name)));
  const left = useStore((s) => leftOf(s.servers, name));
  const key = `${serverId}/${playerKey(name)}`;
  const now = useRunning()(key);
  const plays = (servers: string[]) => t("forget.plays", { name, servers: new Intl.ListFormat(i18n.resolvedLanguage).format(servers) });

  const forget = async () => {
    const question = { title: t("forget.title", { name }), description: t("forget.sure"), confirmLabel: t("forget.submit"), destructive: true };
    if (!(await askSure(question))) return;
    let before = false;
    const work = async () => {
      try {
        await api.forgetPlayer(name);
      } catch (error) {
        if (!mayHaveWorked(error)) throw error;
        // Someone else was faster, or only the answer got lost: then no server knows more than a ban.
        const left = await Promise.all(useStore.getState().servers.map(({ id }) => api.player(id, name))).catch(() => undefined);
        // Only an admin gets to see all that is kept, and without a session there are no servers.
        if (!left?.length || !accountNow()?.admin || !left.every((player) => player === null || player.onlyBan)) throw error;
        before = left.every((player) => player === null);
      }
    };
    const failed = () => {
      const servers = playsOn(useStore.getState().servers, name);
      return servers.length ? plays(servers) : t("forget.failed", { name });
    };
    const send = async (): Promise<void> => {
      if (await run(key, "forget", work, { done: () => t(before ? "player.gone" : "forget.done", { name }), failed, question, again: () => send() })) onDone();
    };
    await send();
  };

  const runs = now?.act === "forget";
  return { allowed, off: on.length > 0 || (onlyBan && !runs) || Boolean(now?.late && !runs), runs, why: on.length ? plays(on) : t(onlyBan && !runs ? `forget.${left}` : "forget.hint"), forget };
}

/** Something else runs for this player: their request and reports wait for it. */
export const useWaits = (serverId: string, name: string) => Boolean(useRunning()(`${serverId}/${playerKey(name)}`)?.late);

/** Closing a report. What to do with the player is in usePlayer. */
export function useReport(serverId: string) {
  const { t } = useTranslation();
  const server = useServer(serverId);
  return ({ id, player: name }: Report, from: Element) =>
    void instant(
      serverId,
      {
        key: `report:${id}`,
        apply: ({ reports }) => (reports?.some((one) => one.id === id) ? { reports: reports.filter((one) => one.id !== id) } : null),
        send: () => api.closeReport(serverId, id),
        done: t("reports.closed", { name }),
        failed: refused(t("reports.closeFailed", { name }), name, server?.name),
        gone: t("reports.gone", { name }),
        isDone: ({ reports }) => reports !== null,
      },
      from,
    );
}

/** The same for an open join request. */
export function useRequest(serverId: string) {
  const { t } = useTranslation();
  const open = useOpenEntry(serverId);
  const server = useServer(serverId);
  const answer = ({ id, name }: JoinRequest, accept: boolean) => (from: Element) =>
    void instant(
      serverId,
      {
        key: playerKey(name),
        apply: (now) => answered(now, id, accept),
        send: () => api.answerRequest(serverId, id, accept),
        done: t(!accept ? "players.declined" : server?.maintenance ? "maintenance.accepted" : "players.accepted", { name }),
        failed: refused(t(accept ? "players.acceptFailed" : "players.declineFailed", { name }), name, server?.name, accept ? FOR_WHITELIST : undefined),
        hopeless,
        gone: t("players.answered", { name }),
        // Only accepting leaves a trace, and a helper does not see it.
        isDone: ({ whitelist }) => accept && whitelist.some((other) => samePlayer(other, name)),
        // Only the live data knows what the other one said.
        left: (now) => answered(now, id, false),
      },
      from,
    );

  const menu = (request: JoinRequest) => (row: Element): MenuEntry[] => [
    open(request.name),
    { id: "accept", label: t("menu.accept"), icon: <DrawnIcon icon={check} />, onSelect: () => answer(request, true)(row) },
    { id: "decline", label: t("menu.decline"), icon: <DrawnIcon icon={close} />, onSelect: () => answer(request, false)(row) },
    { type: "divider", id: "copies" },
    { id: "copy", label: t("menu.copyName"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(request.name) },
    { id: "discord", label: t("menu.copyDiscord"), icon: <DrawnIcon icon={copyIcon} dashed={!request.discord} />, disabled: !request.discord, onSelect: () => request.discord && copy(request.discord) },
  ];

  return { answer, menu };
}
