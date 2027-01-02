import { isOpenLink } from "../joinLinks";
import { isShutOut } from "../joinRequests";
import { samePlayer } from "../playerName";
import type { JoinPage } from "./joinPage";
import { publicLook } from "./pageLook";
import type { JoinAnswer, JoinLink, LinkPlan, Server } from "./types";

/** An answer page works this long after the request. */
const ANSWERS = 30 * 86_400_000;

const isOver = ({ until }: JoinLink) => until !== null && until <= Date.now();

/** 128 bits. */
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** maker is the id of the account, which outlasts its name. */
type Kept = JoinLink & { server: string; maker: string };
/** One who came by a link. accepted is null while the request is open. */
type Asked = { server: string; player: string; at: number; request?: string; accepted: boolean | null };

/** The invite links of all servers and what became of those who used them. The caller asks for the right and tells the pages. */
export function createLinks(servers: Server[], makerOf: (name: string) => string) {
  const links = new Map<string, Kept>(servers.flatMap(({ id: server, links: some }) => some!.toReversed().map((link) => [newToken(), { ...link, server, maker: makerOf(link.by) }] as const)));
  const answers = new Map<string, Asked>();
  let last = links.size;

  const drop = (over: (link: Kept) => boolean) => {
    const gone = [...links].filter(([, link]) => over(link));
    for (const [token] of gone) links.delete(token);
    return gone.map(([, link]) => link);
  };

  return {
    /** The open ones, newest first. */
    of: (server: string): JoinLink[] =>
      [...links.values()]
        .filter((link) => link.server === server && isOpenLink(link))
        .map(({ id, name, by, at, until, uses, used, direct, note }) => ({ id, name, by, at, until, uses, used, direct, note }))
        .reverse(),
    add(server: string, { id: maker, name: by }: { id: string; name: string }, { name, lasts, uses, direct, note }: LinkPlan) {
      drop(isOver);
      const token = newToken();
      const id = `l${++last}`;
      const at = Date.now();
      links.set(token, { id, name, by, at, until: lasts === null ? null : at + lasts, uses, used: 0, direct, note, server, maker });
      return { id, token };
    },
    /** Undefined for one that is unknown, ended or over. One that is used up is still there until its time is over. */
    find(token: string) {
      const link = links.get(token);
      return link && !isOver(link) ? link : undefined;
    },
    end: drop,
    /** Counts one use and gives back the token of the answer page. request is left out for someone who is on the whitelist by now. */
    use(token: string, player: string, request?: string) {
      const link = links.get(token)!;
      links.set(token, { ...link, used: link.used + 1 });
      for (const [old, { at }] of answers) if (at + ANSWERS <= Date.now()) answers.delete(old);
      const answer = newToken();
      answers.set(answer, { server: link.server, player, at: Date.now(), request, accepted: request === undefined || null });
      return answer;
    },
    /** After every change of a server: a request that left was accepted when its name is on the whitelist now. */
    follow(server: Server) {
      for (const [token, asked] of answers) {
        if (asked.server !== server.id || asked.accepted !== null || server.requests.some(({ id }) => id === asked.request)) continue;
        answers.set(token, { ...asked, accepted: isIn(server, asked.player) });
      }
    },
    /** Null for one that is unknown, too old or no longer true. */
    answer(token: string, find: (id: string) => Server | undefined, pageOf: (id: string) => JoinPage): JoinAnswer | null {
      const asked = answers.get(token);
      const server = asked && find(asked.server);
      if (!server || asked.at + ANSWERS <= Date.now() || (asked.accepted && !isIn(server, asked.player))) return null;
      const { look, texts } = pageOf(server.id);
      const all = { server: server.name, accent: server.accent, icon: server.icon, look: publicLook(look), player: asked.player };
      if (asked.accepted) return { status: "accepted", ...all, address: server.address, maintenance: server.maintenance !== null };
      return asked.accepted === null ? { status: "waiting", ...all, sent: { en: texts.en.sent, de: texts.de.sent } } : { status: "declined", ...all };
    },
    /** The name on a page of an answer that still works. */
    asked: (server: string, name: string) => [...answers.values()].find((asked) => asked.server === server && asked.at + ANSWERS > Date.now() && samePlayer(asked.player, name))?.player,
    /** The pages of their answers. */
    forgetPlayer(name: string) {
      for (const [token, { player }] of answers) if (samePlayer(player, name)) answers.delete(token);
    },
    forget(server: string) {
      drop((link) => link.server === server);
      for (const [token, asked] of answers) if (asked.server === server) answers.delete(token);
    },
  };
}

const isIn = (server: Server, player: string) => server.whitelist.some((name) => samePlayer(name, player)) && !isShutOut(server, player);
