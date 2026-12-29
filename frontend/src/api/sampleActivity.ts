import { plain } from "../countdown";
import { ACTIVITY_PAGE, COUNT_FOR, COUNTED, GROUP_OF, inOrder, KEEP_DAYS, type Activity, type ActivityFilter, type ActivityPage, type ActivityPerson, type By, type Deed } from "./activity";
import { nightOff } from "./sampleHours";
import { TOKEN_AGE } from "./sampleDiscord";
import type { Server } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_COMMAND = 200;

type Place = Pick<Server, "id" | "name">;
type Fresh = Deed & Pick<Activity, "at" | "by" | "server">;
type Kept = Fresh & { id: number };

// Minecraft's own commands whose arguments everyone in the game may know. Private messages (msg, tell, w, teammsg, tm, tellraw, title) are left out on purpose.
const OPEN = new Set(
  "advancement attribute ban ban-ip banlist bossbar clear clone damage data datapack debug defaultgamemode deop difficulty effect enchant execute experience fill fillbiome forceload function gamemode gamerule give help item kick kill list locate loot me op pardon pardon-ip particle place playsound publish random recipe reload return ride rotate save-all save-off save-on say schedule scoreboard seed setblock setidletimeout setworldspawn spawnpoint spectate spreadplayers stop stopsound summon tag team teleport tick time tp transfer trigger weather whitelist worldborder xp".split(" "),
);

/** Free text without web addresses: one can be a private link. */
const unlinked = (text: string) =>
  text
    .split(" ")
    .map((word) => (/:\/\/|\w\.[^\s.:/?#]+(:\d+)?[/?#]./.test(word) ? "…" : word))
    .join(" ");

/** The rule for commands: arguments stay only behind one of Minecraft's own that carries no secret. Behind any other, such as /login of a mod, they are cut, also after "run". */
export function commandText(typed: string) {
  const words = plain(typed, 2000).replace(/^\//, "").split(/\s+/);
  const secret = words.findIndex((word, i) => (i === 0 || words[i - 1].toLowerCase() === "run") && !OPEN.has(word.toLowerCase().replace(/^\/?(minecraft:)?/, "")));
  const text = unlinked((secret === -1 || secret === words.length - 1 ? words : [...words.slice(0, secret + 1), "…"]).join(" "));
  return text.length > MAX_COMMAND ? `${plain(text, MAX_COMMAND)}…` : text;
}

// The ids of the sample's accounts.
const admin = { id: "a4", name: "admin" };
const mira = { id: "a2", name: "mira" };
const jonas = { id: "a3", name: "jonas" };
// These two are gone since.
const tobi = { id: "a0", name: "tobi" };
const event: Place = { id: "winter-event", name: "Winter event" };

const placed = (server?: Place) => (server ? { id: server.id, name: server.name } : null);

/** The last weeks. Fits the players' marks, the hours, the backups and the sessions of the sample. */
function firstEntries([survival, creative, modded]: Place[], now: number): Fresh[] {
  const nightly = new Date(now).setHours(4, 0, 0, 0);
  const lastNight = nightly > now ? nightly - DAY : nightly;
  const [stop, start] = nightOff(now);
  const list: [ago: number, by: By, deed: Deed, server?: Place][] = [
    [12 * MINUTE, "server", { kind: "crashed" }, modded],
    [47 * MINUTE, admin, { kind: "command", text: "say The bridge at spawn is open" }, survival],
    [52 * MINUTE, admin, { kind: "command", text: "login …" }, modded],
    [55 * MINUTE, admin, { kind: "started" }, modded],
    [2 * HOUR + 10 * MINUTE, mira, { kind: "accepted", player: "PixelPaula" }, creative],
    [2 * HOUR + 40 * MINUTE, mira, { kind: "declined", player: "FreeDiamonds" }, survival],
    [5 * HOUR, admin, { kind: "signIn" }],
    [5 * HOUR + MINUTE, admin, { kind: "signInFailed", count: 1 }],
    [8 * HOUR, "unknown", { kind: "signInFailed", count: 9 }],
    [8 * HOUR + 10 * MINUTE, "unknown", { kind: "signInFailed", count: 23 }],
    [19 * HOUR, admin, { kind: "stopped" }, creative],
    [19 * HOUR + 26 * MINUTE, admin, { kind: "settingsSaved", tabs: ["general", "minecraft"] }, creative],
    [27 * HOUR + 18 * MINUTE, jonas, { kind: "passwordWrong", count: 3 }],
    [27 * HOUR + 32 * MINUTE, jonas, { kind: "accepted", player: "Nachtfalter" }, survival],
    [27 * HOUR + 40 * MINUTE, jonas, { kind: "signIn" }],
    [2 * DAY, mira, { kind: "linkMade", direct: false, uses: 5, lasts: 7 * DAY }, survival],
    [2 * DAY + 3 * HOUR + 14 * MINUTE, admin, { kind: "crashRestart", on: false }, modded],
    [2 * DAY + 3 * HOUR + 37 * MINUTE, admin, { kind: "backupDownloaded", of: lastNight - 2 * DAY }, survival],
    [3 * DAY + 3 * HOUR + 48 * MINUTE, admin, { kind: "maintenanceOff" }, survival],
    [3 * DAY + 4 * HOUR, admin, { kind: "restarted" }, survival],
    [3 * DAY + 4 * HOUR + 5 * MINUTE, admin, { kind: "countdownPlanned", action: "restart", seconds: 300 }, survival],
    [3 * DAY + 4 * HOUR + 7 * MINUTE, admin, { kind: "maintenanceOn", kicked: 0 }, survival],
    [3 * DAY + 4 * HOUR + 20 * MINUTE, admin, { kind: "settingsSaved", tabs: ["minecraft", "countdown"] }, survival],
    [now - start, admin, { kind: "started" }, survival],
    [now - stop, admin, { kind: "stopped" }, survival],
    [4 * DAY, mira, { kind: "signIn" }],
    [4 * DAY - 9 * MINUTE, mira, { kind: "passwordChanged" }],
    [5 * DAY, admin, { kind: "banned", player: "xX_griefer_Xx", reason: "Took apart three houses at spawn", lasts: 7 * DAY }, survival],
    [6 * DAY, mira, { kind: "kicked", player: "xX_griefer_Xx", reason: "Leave other people's chests alone" }, survival],
    [7 * DAY + HOUR + 23 * MINUTE, mira, { kind: "listed", player: "lena_baut" }, creative],
    [9 * DAY, admin, { kind: "signIn" }],
    [9 * DAY - 24 * MINUTE, admin, { kind: "accountChanged", account: "mira", parts: ["servers"], role: { moderator: 2, helper: 0 } }],
    [11 * DAY + 3 * HOUR + 28 * MINUTE, admin, { kind: "accountRemoved", account: "tobi" }],
    [12 * DAY + 2 * HOUR + 13 * MINUTE, tobi, { kind: "serverRemoved" }, event],
    [12 * DAY + 2 * HOUR + 16 * MINUTE, tobi, { kind: "stopped" }, event],
    [14 * DAY + 5 * MINUTE, tobi, { kind: "listed", player: "Schneefuchs" }, event],
    [14 * DAY + 34 * MINUTE, tobi, { kind: "started" }, event],
    [14 * DAY + 41 * MINUTE, tobi, { kind: "serverAdded" }, event],
    [16 * DAY, admin, { kind: "signIn" }],
    [16 * DAY - 6 * MINUTE, admin, { kind: "sessionEnded", browser: "Chrome", system: "Android" }],
    [17 * DAY + HOUR + 52 * MINUTE, admin, { kind: "accountChanged", account: "tobi", parts: ["role", "password"], role: "admin" }],
    [18 * DAY + 4 * HOUR + 7 * MINUTE, admin, { kind: "countdownCancelled", action: "stop" }, survival],
    [18 * DAY + 4 * HOUR + 11 * MINUTE, admin, { kind: "countdownPlanned", action: "stop", seconds: 900 }, survival],
    [20 * DAY, mira, { kind: "kicked", player: "TinkerTom", reason: "" }, survival],
    [24 * DAY + 2 * HOUR + 38 * MINUTE, admin, { kind: "backupDeleted", of: lastNight - 40 * DAY }, survival],
    [24 * DAY + 2 * HOUR + 49 * MINUTE, admin, { kind: "backupMade" }, survival],
    [25 * DAY, admin, { kind: "signIn" }],
    [30 * DAY + 5 * HOUR + 19 * MINUTE, admin, { kind: "accountAdded", account: "tobi", role: { moderator: 1, helper: 1 } }],
    [33 * DAY + 2 * HOUR, "script", { kind: "accountChanged", account: "jonas", parts: ["password"] }],
    [38 * DAY, mira, { kind: "unbanned", player: "oxid4te" }, survival],
    [41 * DAY, admin, { kind: "banned", player: "oxid4te", reason: "Duplicated diamonds" }, survival],
    [TOKEN_AGE, admin, { kind: "discordTokenSet" }],
    [60 * DAY, admin, { kind: "accountAdded", account: "jonas", role: { moderator: 0, helper: 1 } }],
    [60 * DAY + 10 * MINUTE, admin, { kind: "serverAdded" }, modded],
  ];
  const backups = Array.from({ length: 45 }, (_, i): Fresh => ({ kind: "backupMade", at: lastNight - i * DAY, by: "schedule", server: placed(survival) }));
  return [...list.map(([ago, by, deed, server]): Fresh => ({ ...deed, at: now - ago, by, server: placed(server) })), ...backups].sort((a, b) => a.at - b.at);
}

type Hands = {
  /** Whether the player has a page there now. */
  knows: (server: string, player: string) => boolean;
  /** Whether the account is still there. */
  isThere: (account: string) => boolean;
  changed: () => void;
};

/** Who did what. Entries are only ever added, and leave after 90 days. */
export function createActivity(servers: Server[], now: number, { knows, isThere, changed }: Hands) {
  let count = 0;
  // Oldest first.
  let kept: Kept[] = firstEntries(servers, now).map((entry) => ({ ...entry, id: ++count }));

  const shown = (entry: Kept) => {
    const there = "player" in entry && { playerThere: entry.server !== null && knows(entry.server.id, String(entry.player)) };
    return { ...entry, id: String(entry.id), ...there } as Activity;
  };

  const peopleOf = (entries: Kept[]) => {
    // The newest entry of each counts.
    const people = new Map<string, ActivityPerson>();
    for (const { by, at } of entries) if (typeof by === "object") people.set(by.id, { ...by, removed: !isThere(by.id), last: at });
    return inOrder([...people.values()]);
  };

  return {
    add(by: By, deed: Deed, server?: Place) {
      const who = typeof by === "string" ? by : { id: by.id, name: by.name };
      const what = deed.kind === "command" ? { ...deed, text: commandText(deed.text) } : "name" in deed ? { ...deed, name: unlinked(deed.name) } : deed.kind === "kicked" || deed.kind === "banned" ? { ...deed, reason: unlinked(deed.reason) } : deed;
      const at = Date.now();
      const counts = COUNTED.has(what.kind);
      const same = (entry: Kept) => (typeof who === "string" ? entry.by === who : typeof entry.by === "object" && entry.by.id === who.id);
      const first = counts && kept.findLast((entry) => entry.kind === what.kind && entry.at > at - COUNT_FOR && same(entry));
      if (first && "count" in first) kept = kept.map((entry) => (entry === first ? { ...first, count: (first.count ?? 1) + 1 } : entry));
      else kept.push({ ...what, ...(counts && { count: 1 }), id: ++count, at, by: who, server: placed(server) } as Kept);
      changed();
    },
    page({ server, person, groups }: ActivityFilter, before?: string): ActivityPage {
      const since = Date.now() - KEEP_DAYS * DAY;
      kept = kept.filter((entry) => entry.at >= since);
      const found = kept
        .filter(
          (entry) =>
            (before === undefined || entry.id < Number(before)) &&
            (server === undefined || entry.server?.id === server) &&
            (person === undefined || (typeof entry.by === "object" && entry.by.id === person)) &&
            (groups === undefined || groups.includes(GROUP_OF[entry.kind])),
        )
        .reverse();
      return {
        entries: found.slice(0, ACTIVITY_PAGE).map(shown),
        more: found.length > ACTIVITY_PAGE,
        people: peopleOf(kept),
        // The newest name of each.
        servers: [...new Map(kept.flatMap((entry) => (entry.server ? [[entry.server.id, entry.server.name] as const] : [])))].map(([id, name]) => ({ id, name })),
      };
    },
    /** A new install. */
    clear() {
      kept = [];
    },
  };
}
