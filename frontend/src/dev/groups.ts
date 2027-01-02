import type { PublicKind } from "../api/sampleDev";
import type { dev } from "../api";

type Event = keyof NonNullable<typeof dev>["triggers"];

/** What can happen, as the dev tools sort it. groups.test.ts misses one that is not here. */
export const EVENTS = [
  { title: "players", icon: "users", events: ["join", "leave", "chat", "banEnds", "request", "requestNote", "requestLink", "requestBanned", "faster", "linkEnds", "linksFull", "linksOff", "report", "reportTwo", "reportLong", "reportPage", "reportsOff", "forgotten", "operator", "discordBanFails", "discordBansOff"] },
  { title: "server", icon: "server", events: ["crash", "outOfMemory", "staysDown", "online", "restartNeeded", "maintenance", "load", "accent", "channelGone", "roleStep", "rolesOff", "modsMany", "uploadBreaks"] },
  { title: "time", icon: "clock", events: ["countdown", "countdownLong", "countdownCancel", "backup", "restoreFails", "copyFails", "job", "jobMissed"] },
  { title: "console", icon: "terminal", events: ["lag", "error", "lines"] },
] as const satisfies { title: string; icon: string; events: Event[] }[];

export const PUBLIC = [
  { title: "status", icon: "timeline", kinds: ["status", "statusFull", "statusOff"] },
  { title: "map", icon: "mapPin", kinds: ["map", "mapNoPlayers", "mapPrivate", "mapMember"] },
  { title: "report", icon: "flag", kinds: ["reportPage", "reportPageFull", "reportPageOff"] },
] as const satisfies { title: string; icon: string; kinds: PublicKind[] }[];
