import type { JoinPage } from "./joinPage";
import { MAX_LINK_NAME, MAX_LINKS, USUAL_LINK } from "../joinLinks";
import { answered, withRequest } from "../joinRequests";
import { samePlayer } from "../playerName";
import { countFrom, MAX_PAGE_REPORTS, MAX_REPORT, MAX_REPORTS } from "../reports";
import { CHAT, crashLines, createSample, line, pick } from "./sample";
import type { BotKind } from "./sampleDiscord";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { DEFAULT_STATUS_PAGE, STATUS_PARTS, type StatusPage } from "./statusPage";
import type { Api, JoinNote, Report, Server, Session } from "./types";

/** owner is the main owner, coOwner another one. */
export type Look = "owner" | "coOwner" | "admin" | "serverAdmin" | "moderator" | "helper" | "signedOut" | "setup";
export type CodeStepKind = "soonOver" | "clockOff";
export type SetupKind = "code" | "wait" | "open";
export type InviteKind = "fresh" | "note" | "soon" | "expired" | "used";
/** Some without one, one as long as it can be. */
const LINK_NAMES = ["", "Building club", "Pinned in the forum", "Summer-camp-at-the-lake-with-everyone-2026".slice(0, MAX_LINK_NAME), ""];
export type LinkKind = "asks" | "note" | "direct" | "usedUp";
export type AnswerKind = "waiting" | "accepted" | "declined" | "over";
export const PUBLIC_KINDS = ["status", "statusFull", "statusOff", "map", "mapNoPlayers", "mapPrivate", "mapMember", "reportPage", "reportPageFull", "reportPageOff"] as const;
export type PublicKind = (typeof PUBLIC_KINDS)[number];

const NAMES: Record<Look, string | null> = { owner: "owner", coOwner: "finja", admin: "admin", serverAdmin: "nora", moderator: "mira", helper: "jonas", signedOut: "", setup: null };

export function lookOf(session: Session): Look {
  if (session.status !== "signedIn") return session.status;
  const { admin, owner, coOwner, servers } = session.account;
  if (owner) return "owner";
  if (coOwner) return "coOwner";
  if (admin) return "admin";
  const roles = Object.values(servers);
  if (roles.includes("admin")) return "serverAdmin";
  return roles.includes("moderator") ? "moderator" : "helper";
}

export const hasOwnPassword = (session: Session) => session.status === "signedIn" && session.account.ownPassword;

// The hard ones for contrast, and back to none.
const ACCENTS = [null, "#ffee00", "#ffffff", "#000000", "#0000ff"];

const running = ({ state }: Server) => state === "online";
const busy = (server: Server) => running(server) && server.online.length > 0;
const free = (server: Server) => running(server) && !server.countdown;

const OWN_TEXTS: JoinPage["texts"] = {
  en: { heading: "Come build with us", intro: "Hi {name}, you are one step from {server}.\nWe answer within a day.", question: "What do you like to build?", button: "Ask to join", sent: "Thanks {name}. We will message you in Discord." },
  de: { heading: "Bau mit uns", intro: "Hallo {name}, nur noch ein Schritt bis {server}.\nWir antworten innerhalb eines Tages.", question: "Was baust du gern?", button: "Anfrage schicken", sent: "Danke {name}. Wir schreiben dir in Discord." },
};

const ALL_PARTS = Object.fromEntries(STATUS_PARTS.map((part) => [part, true])) as StatusPage["parts"];

/** The sample with a second way in for the dev tools, past the rights. The api itself keeps them. */
export function createSampleDev() {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  let sample = createSample(changed);
  let answers = { fail: false, slow: false };
  let count = 0;
  // Goes up with each new session or sample. A slow action from before is dropped.
  let turn = 0;
  /** At the next kick or answer someone else is there first. */
  let faster = false;
  const beSecond = (key: keyof Api, [id, which]: string[]) => {
    if (!faster || (key !== "kick" && key !== "answerRequest")) return;
    faster = false;
    if (key === "kick") return sample.hands.leave(id, which, `${which} lost connection: Disconnected`);
    const server = sample.hands.servers().find((one) => one.id === id);
    const asked = server?.requests.find((one) => one.id === which);
    if (!server || !asked) return;
    sample.hands.change(id, answered(server, which, false)!);
    sample.hands.act("mira", { kind: "declined", player: asked.name }, id);
  };
  /** Cuts the live data off. */
  let lose: (() => void) | undefined;

  const call =
    (key: keyof Api) =>
    async (...args: never[]) => {
      const from = turn;
      if (answers.slow) await new Promise((resolve) => setTimeout(resolve, 2000));
      if (turn !== from) throw new Error("Another session started");
      if (answers.fail) throw new Error("Every action fails");
      beSecond(key, args);
      return (sample.api[key] as (...args: never[]) => unknown)(...args);
    };
  const api = {
    ...Object.fromEntries((Object.keys(sample.api) as (keyof Api)[]).map((key) => [key, call(key)])),
    session: () => sample.api.session(),
    face: (name) => sample.api.face(name),
    connect(onEvent) {
      const { fail, slow } = answers;
      let stop = () => {};
      const lost = () => {
        stop();
        onEvent({ type: "lost" });
      };
      const begin = () => (fail ? lost() : void (stop = sample.api.connect(onEvent)));
      const timer = fail || slow ? setTimeout(begin, slow ? 2000 : 0) : begin();
      lose = lost;
      return () => {
        if (timer) clearTimeout(timer);
        if (lose === lost) lose = undefined;
        stop();
      };
    },
  } as Api;

  const request = ({ id, requests }: Server, { note, link, as }: { note?: string; link?: boolean; as?: string } = {}) => {
    const name = `Waldkauz${++count}`;
    sample.hands.change(id, { requests: withRequest(requests, { id: `dev${count}`, name: as ?? name, discord: link ? null : name.toLowerCase(), at: Date.now(), note }) });
  };

  const report = ({ id, reports, online, whitelist, discordNames }: Server, text: string, from: Report["from"] = "discord", by = from === "page" ? "Waldkauz" : "haselmaus") => {
    const player = online[0]?.name ?? whitelist[0] ?? `Waldkauz${++count}`;
    // Every second one picks the Discord person.
    const discord = ++count % 2 || from === "page" ? null : (discordNames.find((known) => known.player === player)?.discord ?? null);
    sample.hands.change(id, { reports: [{ id: `dev${count}`, from, player, discord, by, at: Date.now(), text }, ...(reports ?? [])] });
  };
  const reporting = ({ reports }: Server) => reports !== null && countFrom(reports, "discord") < MAX_REPORTS;

  const guest = (server: Server) => sample.hands.guests(server).find((name) => !server.online.some((p) => p.name.toLowerCase() === name.toLowerCase()));

  const idle = (name: string) => !sample.hands.servers().some(({ online }) => online.some((p) => p.name.toLowerCase() === name.toLowerCase()));

  const crash = ({ id, memory }: Server, lines = crashLines(), trouble: Server["trouble"] = null) => {
    sample.hands.log(id, ...lines);
    sample.hands.change(id, { state: "crashed", since: Date.now(), trouble, online: [], cpu: 0, map: null, memory: { ...memory, used: 0 } });
  };
  const lag = () => line("Can't keep up! Is the server overloaded? Running 5012ms or 100 ticks behind", "warn");

  /** What can happen to a server, and when. */
  const triggers = {
    join: {
      when: (server: Server) => running(server) && server.online.length < server.maxPlayers && Boolean(!server.maintenance || guest(server)),
      run(server: Server) {
        const { id, online } = server;
        const name = guest(server) ?? `Waldkauz${++count}`;
        sample.hands.log(id, line(`${name} joined the game`));
        sample.hands.change(id, { online: [{ name, joinedAt: Date.now() }, ...online] });
      },
    },
    leave: { when: busy, run: ({ id, online }: Server) => sample.hands.leave(id, online[0].name, `${online[0].name} lost connection: Disconnected`) },
    chat: { when: busy, run: ({ id, online }: Server) => sample.hands.log(id, line(`<${pick(online).name}> ${pick(CHAT)}`)) },
    banEnds: {
      when: ({ banned }: Server) => banned.some((ban) => ban.until !== null),
      run: ({ id, banned }: Server) => sample.hands.change(id, { banned: banned.map((ban) => (ban.until === null ? ban : { ...ban, until: Date.now() })) }),
    },
    request: { when: () => true, run: (server: Server) => request(server) },
    requestNote: { when: () => true, run: (server: Server) => request(server, { note: "Mossfox told me about you, I mostly build with redstone" }) },
    requestLink: { when: () => true, run: (server: Server) => request(server, { link: true }) },
    /** Cannot happen in the sample: a ban closes what they asked. */
    requestBanned: { when: ({ banned }: Server) => banned.length > 0, run: (server: Server) => request(server, { as: server.banned[0].player }) },
    faster: { when: () => true, run: () => void (faster = true) },
    linkEnds: { when: ({ links }: Server) => Boolean(links?.length), run: ({ id }: Server) => sample.hands.endLink(id) },
    linksFull: {
      when: ({ links }: Server) => links !== null && links.length < MAX_LINKS,
      run({ id, links }: Server) {
        if (!links) return;
        for (let i = links.length; i < MAX_LINKS; i++) sample.hands.makeLink(id, { ...USUAL_LINK, name: LINK_NAMES[i % LINK_NAMES.length], uses: 1 + (i % 9), direct: i % 3 === 0, note: i % 3 === 0 ? "off" : i % 2 ? "required" : "optional", ...(i % 4 === 0 && { lasts: null, uses: null }) });
      },
    },
    linksOff: { when: () => true, run: ({ id, links }: Server) => sample.hands.allowLinks(id, links === null) },
    report: { when: reporting, run: (server: Server) => report(server, "Pushed me into the lava at the spawn portal") },
    reportTwo: {
      when: reporting,
      run(server: Server) {
        const two = ["Kesselflicker", "Kesselhaus"];
        sample.hands.change(server.id, { discordNames: [...server.discordNames.filter(({ player }) => !two.includes(player)), ...two.map((player) => ({ player, discord: "kessel.zwei" }))] });
        report(server, "Opened my gate at night and let the cows out", "discord", "kessel.zwei");
      },
    },
    reportLong: { when: reporting, run: (server: Server) => report(server, `${"It started at the harbour and went on in my base. ".repeat(20)}`.slice(0, MAX_REPORT)) },
    reportPage: {
      when: ({ reports }: Server) => countFrom(reports, "page") < MAX_PAGE_REPORTS,
      run(server: Server) {
        // The page can be off.
        sample.hands.setPages(server.id, { report: { public: true } });
        report(server, "Broke the gate of my base and took two horses", "page");
      },
    },
    reportsOff: { when: () => true, run: ({ id }: Server) => sample.hands.allowReports(id) },
    /** The first one who does not play. */
    forgotten: {
      when: ({ whitelist }: Server) => whitelist.some(idle),
      run: ({ whitelist }: Server) => sample.hands.forgetPlayer(whitelist.find(idle)!),
    },
    /** Someone nobody here knows, from outside of Specula. The next click takes it away again. */
    operator: {
      when: () => true,
      run({ id, operators }: Server) {
        const name = "Eulenspiegel";
        sample.hands.change(id, { operators: operators.some((other) => samePlayer(other, name)) ? operators.filter((other) => !samePlayer(other, name)) : [...operators, name] });
      },
    },
    discordBanFails: {
      when: ({ banned }: Server) => banned.some((ban) => ban.discord),
      run: ({ id, banned }: Server) => sample.hands.change(id, { banned: banned.map((ban) => (ban.discord ? { ...ban, discord: "failed" } : ban)) }),
    },
    discordBansOff: { when: () => true, run: () => sample.hands.allowDiscordBans() },
    channelGone: { when: ({ id }: Server) => sample.hands.hasChannel(id), run: ({ id }: Server) => sample.hands.loseChannel(id) },
    roleStep: { when: () => true, run: ({ id }: Server) => sample.hands.stepRole(id) },
    rolesOff: { when: () => true, run: () => sample.hands.allowRoles() },
    lag: { when: running, run: ({ id }: Server) => sample.hands.log(id, lag()) },
    error: { when: () => true, run: ({ id }: Server) => sample.hands.log(id, line("Failed to save chunk [12, -7]", "error", "IO-Worker-3")) },
    lines: { when: () => true, run: ({ id }: Server) => sample.hands.log(id, ...Array.from({ length: 200 }, (_, i) => line(`Saved chunk ${i + 1} of 200`))) },
    load: { when: running, run: ({ id, memory }: Server) => sample.hands.change(id, { cpu: 97, memory: { ...memory, used: memory.limit * 0.95 } }) },
    restartNeeded: { when: (server: Server) => running(server) && !server.restartNeeded, run: ({ id }: Server) => sample.hands.change(id, { restartNeeded: true }) },
    backup: {
      when: ({ backingUp, restoring }: Server) => !backingUp && !restoring,
      run: ({ id }: Server) => void sample.hands.backUp(id).catch(() => {}),
    },
    restoreFails: {
      when: ({ state, backups, backingUp, restoring }: Server) => (state === "offline" || state === "crashed") && backups.length > 0 && !backingUp && !restoring,
      run: ({ id }: Server) => sample.hands.failRestore(id),
    },
    copyFails: { when: () => true, run: () => sample.hands.failCopy() },
    accent: { when: () => true, run: ({ id, accent }: Server) => sample.hands.change(id, { accent: ACCENTS[(ACCENTS.indexOf(accent) + 1) % ACCENTS.length] }) },
    crash: { when: running, run: (server: Server) => crash(server) },
    /** The system ends it from outside, so its log just breaks off. */
    outOfMemory: { when: running, run: (server: Server) => crash(server, [lag()], "outOfMemory") },
    /** As if the third new try failed too. */
    staysDown: {
      when: (server: Server) => running(server) && server.restartAfterCrash,
      run(server: Server) {
        sample.hands.useUpTries(server.id);
        crash(server);
      },
    },
    countdown: { when: free, run: ({ id }: Server) => sample.hands.plan(id, "restart", 12) },
    countdownLong: { when: free, run: ({ id }: Server) => sample.hands.plan(id, "backup", 10 * 60, "Finish your builds, the backup takes a moment") },
    countdownCancel: { when: ({ countdown }: Server) => countdown !== null, run: ({ id }: Server) => sample.hands.cancelPlan(id) },
    maintenance: { when: () => true, run: ({ id }: Server) => sample.hands.maintain(id) },
    job: { when: ({ nextJob }: Server) => nextJob !== null, run: ({ id }: Server) => sample.hands.hurry(id, 20) },
    jobMissed: { when: ({ nextJob }: Server) => nextJob !== null, run: ({ id }: Server) => sample.hands.hurry(id, -5 * 60) },
    uploadBreaks: { when: ({ mods }: Server) => mods !== null, run: () => sample.hands.breakUpload() },
    modsMany: { when: ({ mods }: Server) => mods !== null, run: ({ id }: Server) => sample.hands.fillMods(id) },
    online: {
      when: ({ state, restoring }: Server) => state !== "online" && state !== "starting" && !restoring,
      run: ({ id }: Server) => void sample.hands.start(id).catch(() => {}),
    },
  };

  const dev = {
    lose: () => lose?.(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    servers: () => sample.hands.servers(),
    session: () => sample.hands.session(),
    lookAs(look: Look): Session {
      const name = NAMES[look];
      turn++;
      sample.hands.saveSession(name);
      sample.hands.setup.forget();
      // Someone may have changed or removed that account, or set its password.
      const session = sample.hands.session();
      if (name && (lookOf(session) !== look || !hasOwnPassword(session))) sample.hands.restoreAccount(name);
      return sample.hands.session();
    },
    /** lotte, who still has the password an admin gave her. */
    givenPassword(): Session {
      turn++;
      sample.hands.setup.forget();
      sample.hands.restoreAccount("lotte");
      return sample.hands.session();
    },
    /** A new setup: before its code, after five wrong ones or after the right one. */
    setup(kind: SetupKind): Session {
      const session = dev.lookAs("setup");
      if (kind === "wait") for (let i = 0; i < 5; i++) sample.hands.setup.send("wrong");
      if (kind === "open") sample.hands.setup.send(SAMPLE_SETUP_CODE);
      return session;
    },
    /** As if the 10 minutes were over. */
    expirePassword(): Session {
      sample.hands.expirePassword();
      return sample.hands.session();
    },
    switchTwoFactor(): Session {
      sample.hands.switchTwoFactor();
      return sample.hands.session();
    },
    /** finja's sign in, 15 seconds before the time for the code is over or with a clock that is 2 minutes off. */
    waitForCode(kind: CodeStepKind) {
      turn++;
      sample.hands.setup.forget();
      return { name: "finja", ...(kind === "soonOver" ? sample.hands.waitForCode(15_000) : sample.hands.waitForCode(undefined, 120_000)) };
    },
    /** Something someone else did, another thing each time. */
    addActivity() {
      const server = sample.hands.servers().at(count++ % 3)?.id;
      if (!server) return sample.hands.act("mira", { kind: "signIn" });
      sample.hands.act("mira", count % 2 ? { kind: "listed", player: `Waldkauz${count}` } : { kind: "kicked", player: `Waldkauz${count}`, reason: "Took a boat that was not theirs" }, server);
    },
    addSession: () => sample.hands.addSession(),
    moveOwner: () => sample.hands.moveOwner(),
    swapPassword: () => sample.hands.swapPassword(),
    endSession: () => sample.hands.endSession(),
    swapPerson: () => sample.hands.swapPerson(),
    /** A new sign-up link, its token. */
    invite(kind: InviteKind, server: string) {
      const token = `${kind}-${++count}`;
      const until = { fresh: 0, note: 0, used: 0, soon: Date.now() + 15_000, expired: 1 }[kind];
      sample.hands.invites.set(token, { server, discord: "wanda.w", until, used: kind === "used", note: kind === "note" ? "required" : undefined });
      return token;
    },
    /** A new invite link of the team, its token. */
    link(kind: LinkKind, server: string) {
      // They may be switched off.
      sample.hands.allowLinks(server, true);
      const token = sample.hands.makeLink(server, { ...USUAL_LINK, direct: kind === "direct", note: kind === "note" ? "required" : kind === "direct" ? "off" : "optional" });
      if (kind === "usedUp") sample.hands.useLink(token);
      return token;
    },
    /** The page of someone who used a link, its token. */
    answerPage(kind: AnswerKind, server: string) {
      if (kind === "over") return `over-${++count}`;
      return sample.hands.askByLink(server, `Waldkauz${++count}`, kind === "waiting" ? undefined : kind === "accepted");
    },
    askNote: (server: string, note: JoinNote) => sample.hands.askNote(server, note),
    /** Own texts for the whitelist page and where its form stands, a background that was uploaded stays. The centred one asks for no note. */
    joinLook(server: string, form: JoinPage["look"]["form"]) {
      sample.hands.showJoinPage(server, form, { note: form === "side" ? "optional" : "off", texts: OWN_TEXTS });
    },
    /** Sets a server's public pages for one state and says where to look. */
    publicPage(kind: PublicKind, server: string) {
      if (kind.startsWith("map")) {
        sample.hands.setPages(server, { map: { public: kind === "map" || kind === "mapNoPlayers", players: kind === "map" } });
        return `/map/${server}`;
      }
      if (kind.startsWith("report")) {
        sample.hands.setPages(server, { report: { public: kind !== "reportPageOff" } });
        const one = sample.hands.servers().find((s) => s.id === server)!;
        if (kind === "reportPageFull") for (let i = countFrom(one.reports, "page"); i < MAX_PAGE_REPORTS; i++) triggers.reportPage.run(sample.hands.servers().find((s) => s.id === server)!);
        return `/report/${server}`;
      }
      const full = kind === "statusFull";
      sample.hands.setPages(server, {
        status: { ...DEFAULT_STATUS_PAGE, public: kind !== "statusOff", ...(full && { parts: ALL_PARTS, discord: "https://discord.gg/example" }) },
        map: { public: full, players: full },
        ...(full && { report: { public: true } }),
      });
      return `/status/${server}`;
    },
    bot: (kind: BotKind) => sample.hands.showBot(kind),
    botPublic: () => sample.hands.toggleBotPublic(),
    botAddress: () => sample.hands.toggleBotAddress(),
    triggers,
    answers: () => answers,
    setAnswers(patch: Partial<typeof answers>) {
      answers = { ...answers, ...patch };
      changed();
    },
    addServers() {
      for (let i = 0; i < 5; i++) sample.hands.addServer({ name: `Realm ${sample.hands.servers().length + 1}`, type: "Fabric", version: "26.4.1", memory: 2 });
    },
    removeServers: () => sample.hands.removeServers(),
    /** A whole new sample. What still runs in the old one stays there, so connect again. */
    reset() {
      turn++;
      faster = false;
      sample.hands.end();
      sample = createSample(changed);
      changed();
    },
  };
  return { api, dev };
}
