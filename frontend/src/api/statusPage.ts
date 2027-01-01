import { strangersMap, type MapPage } from "./mapPage";
import { checkPageLook, DEFAULT_PAGE_LOOK, publicLook, type Media, type PageLook } from "./pageLook";
import { checkTexts, type PageTexts } from "./pageTexts";
import type { UptimeDay } from "../uptime";
import type { Server } from "./types";

/** The texts of the status page and their most characters. {server} becomes the server's name. */
export const STATUS_TEXTS = { heading: 60, intro: 300 } as const;
export type StatusTexts = PageTexts<keyof typeof STATUS_TEXTS>;
export const STATUS_PARTS = ["players", "since", "address", "version", "names", "uptime", "map", "join", "report"] as const;
export type StatusPart = (typeof STATUS_PARTS)[number];

export type StatusPage = {
  public: boolean;
  parts: Record<StatusPart, boolean>;
  texts: StatusTexts;
  /** The page is as wide as the window, so look.form does nothing here. */
  look: PageLook;
  /** An invite to the Discord server for the join part, or empty. */
  discord: string;
};

/** What a stranger gets. A part that is switched off is not in it, nor is a crash: that is offline. */
export type PublicStatus = {
  name: string;
  accent: string | null;
  icon: string | null;
  online: boolean;
  /** Hardly anyone can join right now. */
  maintenance?: true;
  texts: StatusTexts;
  look: PageLook;
  players?: { online: number; max: number };
  since?: number;
  address?: string;
  version?: string;
  /** Empty while it is offline. Missing too while nobody knows who plays, as players. */
  names?: string[];
  /** The last 90 days, today last. Only how long, never when or why. */
  uptime?: UptimeDay[];
  /** Null while there is none. */
  map?: string | null;
  /** The map has a page of its own that is public too. */
  mapPage?: true;
  /** whitelist: the bot takes /whitelist for this server. Missing when there is no way in to tell about. */
  join?: { discord: string | null; whitelist: boolean };
  /** Players can be reported on a page of its own. */
  report?: true;
};

const EMPTY = { heading: "", intro: "" };
export const DEFAULT_STATUS_PAGE: StatusPage = {
  public: false,
  parts: { players: true, since: true, address: true, version: true, names: false, uptime: true, map: false, join: false, report: false },
  texts: { en: EMPTY, de: EMPTY },
  look: DEFAULT_PAGE_LOOK,
  discord: "",
};

/** A page saved before a part existed gets that part as it is by default. */
export const readStatusPage = (saved: StatusPage): StatusPage => ({ ...saved, parts: { ...DEFAULT_STATUS_PAGE.parts, ...saved.parts } });

/** Empty is fine, it is optional. */
export const okDiscord = (url: string) => url.length <= 100 && /^$|^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/.test(url.trim());

export function checkStatusPage(page: StatusPage, uploaded: Media[]): StatusPage {
  const { parts, texts, look, discord } = page;
  if (typeof discord !== "string" || !okDiscord(discord)) throw new Error("Not a Discord invite");
  if ([page.public, ...STATUS_PARTS.map((part) => parts[part])].some((on) => typeof on !== "boolean")) throw new Error("A switch is on or off");
  return {
    public: page.public,
    parts: Object.fromEntries(STATUS_PARTS.map((part) => [part, parts[part]])) as StatusPage["parts"],
    texts: checkTexts(STATUS_TEXTS, texts),
    look: checkPageLook(look, uploaded),
    discord: discord.trim(),
  };
}

export function publicStatus(server: Server, { parts, texts, look, discord }: StatusPage, mapPage: MapPage, whitelist: boolean, reportPage: boolean, uptime: () => UptimeDay[]): PublicStatus {
  const online = server.state === "online";
  return {
    name: server.name,
    accent: server.accent,
    icon: server.icon,
    online,
    ...(server.maintenance && { maintenance: true }),
    texts,
    look: publicLook(look),
    ...(parts.address && { address: server.address }),
    ...(parts.version && { version: server.version }),
    ...(parts.join && (discord || whitelist) && { join: { discord: discord || null, whitelist } }),
    ...(parts.names && (!online || server.onlineKnown) && { names: online ? server.online.map((p) => p.name) : [] }),
    ...(parts.uptime && { uptime: uptime() }),
    ...(parts.map && { map: online ? strangersMap(server, mapPage) : null }),
    ...(mapPage.public && { mapPage: true }),
    ...(parts.report && reportPage && { report: true }),
    ...(online && {
      ...(parts.players && server.onlineKnown && { players: { online: server.online.length, max: server.maxPlayers } }),
      // Beside maintenance it would read as when that started.
      ...(parts.since && !server.maintenance && { since: server.since }),
    }),
  };
}
