import type { FastifyInstance, FastifyRequest } from "fastify";
import { can, managesAny, type Right } from "../../../shared/access.ts";
import type { Account, Role } from "../../../shared/contract.ts";
import type { Db } from "../db.ts";
import { Refusal } from "../http/errors.ts";
import type { Parts } from "../parts.ts";
import { codeAccepted } from "../setupCode.ts";
import { createStrangers } from "./limits.ts";
import type { SessionRow } from "./sessions.ts";

/** Who may call a route. */
export type RouteAccess =
  | "public"
  /** Only before the setup is done, without a code. */
  | "setupOpen"
  /** Only before the setup is done, with the code accepted. */
  | "setup"
  /** As setup before it is done, afterwards whoever manages the install or any server. */
  | "setupOrManager"
  /** Whoever manages the install or any server. What they get of it is up to the route. */
  | "manager"
  /** Any account that is signed in. */
  | "account"
  /** Only for GET /api/events, which answers without a session too. */
  | "stream"
  /** Overall admins and owners. For what is about the whole install, and for the little about one server that its own admins may not do. Such a route has :id in its address: :server takes only a { right }, and manage would let them in. */
  | "admin"
  /** Only the main owner: handing over, giving and taking the role of an owner, and the token of the Discord bot. */
  | "owner"
  /** Only owners who are not the main one: giving that up. */
  | "coOwner"
  /** For a route with :server. */
  | { right: Right };

export type Me = { session: SessionRow; account: Account };

declare module "fastify" {
  interface FastifyContextConfig {
    access: RouteAccess;
    /** Lets in who has a password that someone else set, too. Only for changing it, every other route that is not public refuses them. */
    givenPassword?: true;
    /** For what changes the own password or sign in: the body says in `account` whom the form was opened for, and only a session of theirs may send it. */
    ownForm?: true;
  }
  interface FastifyRequest {
    /** Who asks, null for nobody. Only for reading: a change calls askAgain. */
    me: Me | null;
  }
}

/** An account with its rights as they are now. */
export function accountOf(db: Db, id: string): Account | null {
  const row = db.prepare<[string], { id: string; name: string; admin: number; ownPassword: number; minecraftName: string | null; twoFactor: number; coOwner: number; owner: number }>("SELECT id, name, admin, ownPassword, minecraftName, coOwner, EXISTS (SELECT 1 FROM twoFactor WHERE account = accounts.id) AS twoFactor, EXISTS (SELECT 1 FROM owner WHERE account = accounts.id) AS owner FROM accounts WHERE id = ?").get(id);
  if (!row) return null;
  const roles = db.prepare<[string], { server: string; role: Role }>("SELECT server, role FROM roles JOIN servers ON servers.id = server WHERE account = ? AND removedAt IS NULL").all(id);
  const account = { id: row.id, name: row.name, ownPassword: row.ownPassword === 1, ...(row.twoFactor && { twoFactor: true as const }), servers: Object.fromEntries(roles.map(({ server, role }) => [server, role])) };
  const player = row.minecraftName === null ? {} : { minecraftName: row.minecraftName };
  if (row.owner) return { ...account, ...player, admin: true, owner: true };
  if (row.coOwner) return { ...account, ...player, admin: true, coOwner: true };
  return row.admin ? { ...account, ...player, admin: true } : { ...account, admin: false };
}

/** Whether there is a main owner. */
export const isSetUp = ({ db }: Pick<Parts, "db">) => db.prepare("SELECT 1 FROM owner").get() !== undefined;

function whoAsks({ db, cookies, sessions }: Parts, request: FastifyRequest): Me | null {
  const session = sessions.read(cookies.read(request, "session"));
  const account = session && accountOf(db, session.account);
  return account && { session, account };
}

const signedIn = (me: Me | null) => {
  if (!me) throw new Refusal("signedOut");
  return me;
};

/** Throws the Refusal when this route does not let them in. */
function check(parts: Parts, request: FastifyRequest, me: Me | null) {
  const { access, givenPassword } = request.routeOptions.config;
  // First, so that it tells nothing about rights, servers or the setup. The stream says it itself: a page cannot read a refusal of it.
  if (me && !me.account.ownPassword && access !== "public" && access !== "stream" && !givenPassword) throw new Refusal("mustChangePassword");
  checkAccess(parts, request, access, me);
}

function checkAccess(parts: Parts, request: FastifyRequest, access: RouteAccess, me: Me | null): void {
  if (typeof access === "object") {
    const { account } = signedIn(me);
    const { server } = request.params as { server: string };
    const there = parts.db.prepare("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL").get(server);
    // Unknown, removed and without a role are the same answer.
    if (!there || !can(account, server, "answer")) throw new Refusal("unknown");
    if (!can(account, server, access.right)) throw new Refusal("forbidden");
    return;
  }
  switch (access) {
    case "public":
    case "stream":
      return;
    case "setupOpen":
    case "setup":
      if (isSetUp(parts) || (access === "setup" && !codeAccepted(parts, request))) throw new Refusal("forbidden");
      return;
    case "setupOrManager":
      return checkAccess(parts, request, isSetUp(parts) ? "manager" : "setup", me);
    case "manager":
      if (!managesAny(signedIn(me).account)) throw new Refusal("forbidden");
      return;
    case "account":
      signedIn(me);
      return;
    case "admin":
      if (!can(signedIn(me).account, undefined, "manage")) throw new Refusal("forbidden");
      return;
    case "owner":
      if (!signedIn(me).account.owner) throw new Refusal("forbidden");
      return;
    case "coOwner":
      if (!signedIn(me).account.coOwner) throw new Refusal("forbidden");
      return;
    default:
      access satisfies never;
      throw new Refusal("forbidden");
  }
}

const NAMED = new Set<unknown>(["public", "setupOpen", "setup", "setupOrManager", "manager", "account", "stream", "admin", "owner", "coOwner"]);
const RIGHTS = new Set<unknown>(["answer", "players", "manage"]);
/** What is only for one address. */
const ONLY = new Map<unknown, string>([
  ["stream", "/api/events"],
  ["setupOrManager", "/api/setup/info"],
  ["givenPassword", "/api/session/password"],
]);

/** The files of the app and Docker's check: a stranger can ask for them as often as they like. */
const UNCOUNTED = new Set<string | undefined>(["/*", "/api/health"]);

/** An ownForm without an account in its body would refuse everyone, and a body with one that nobody compares is worth nothing. */
function formProblem({ ownForm }: { ownForm?: unknown } = {}, schema?: { body?: unknown }) {
  const { required } = Object(schema?.body) as { required?: unknown };
  const named = Array.isArray(required) && required.includes("account");
  return named === (ownForm === true) && (named || ownForm === undefined) ? null : "needs both an ownForm and an account in its body, or none of them";
}

/** What is wrong with who may call a route, or null. */
function accessProblem(url: string, { access, givenPassword }: { access?: unknown; givenPassword?: unknown } = {}) {
  const byRight = typeof access === "object" && access !== null && "right" in access && RIGHTS.has(access.right);
  if (!byRight && !NAMED.has(access)) return "has no access";
  if (byRight !== url.split("/").includes(":server")) return "needs both :server and a right, or none of them";
  if (givenPassword !== undefined && (givenPassword !== true || ONLY.get("givenPassword") !== url)) return "has a givenPassword that is not for it";
  return ONLY.has(access) && ONLY.get(access) !== url ? "has an access that is not for it" : null;
}

/** Two people share a browser: a form that one left open never works on the account of the other. */
function checkForm({ body, routeOptions }: FastifyRequest, me: Me | null) {
  if (routeOptions.config.ownForm && (body as { account: string }).account !== me?.account.id) throw new Refusal("otherAccount");
}

/** The one gate: every route needs an access, and nobody else gets in. Has to come before every route, it does not see those added earlier. */
export function gate(app: FastifyInstance, parts: Parts) {
  if (app.printRoutes() !== "(empty tree)") throw new Error("A route was added before the gate");
  app.addHook("onRoute", ({ method, url, config, schema }) => {
    const problem = accessProblem(url, config) ?? formProblem(config, schema);
    if (problem) throw new Error(`The route ${String(method)} ${url} ${problem}`);
  });

  const waitOf = createStrangers(parts.steady);
  app.decorateRequest("me", null);
  app.addHook("onRequest", async (request) => {
    // Nothing is there, the not found handler answers.
    if (request.is404) return;
    request.me = whoAsks(parts, request);
    if (!request.me && !UNCOUNTED.has(request.routeOptions.url)) {
      const waitFor = waitOf(request.address);
      if (waitFor > 0) throw new Refusal("wait", waitFor);
    }
    check(parts, request, request.me);
    if (request.me) parts.sessions.use(request.me.session.id);
  });
  // The body is there now, and no password was looked at.
  app.addHook("preHandler", async (request) => checkForm(request, request.me));
}

/** The same for the end of the setup, where nobody is signed in yet: there is still no main owner, and this browser typed the code. */
export function askSetupAgain(parts: Parts, request: FastifyRequest) {
  if (!parts.db.inTransaction) throw new Error("askSetupAgain belongs into sessions.change");
  checkAccess(parts, request, "setup", null);
}

/** Session, account and right of this request as they are now, and whose form it is, or it throws the Refusal. Call it first inside sessions.change. confirmed: also asks for the password when it was typed too long ago. */
export function askAgain(parts: Parts, request: FastifyRequest, { confirmed = false }: { confirmed?: boolean } = {}): Me {
  if (!parts.db.inTransaction) throw new Error("askAgain belongs into sessions.change");
  const me = signedIn(whoAsks(parts, request));
  check(parts, request, me);
  checkForm(request, me);
  if (confirmed && parts.sessions.confirmedFor(me.session) === 0) throw new Refusal("confirm");
  return me;
}
