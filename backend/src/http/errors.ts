import type { FastifyError, FastifyInstance } from "fastify";

export const STATUS = {
  invalid: 400,
  tooCommon: 400,
  same: 400,
  signedOut: 401,
  forbidden: 403,
  confirm: 403,
  mustChangePassword: 403,
  unknown: 404,
  noSuchPlayer: 404,
  /** What this browser had started is over: it begins again. */
  expired: 409,
  /** A form of someone who is not signed in here any more. */
  otherAccount: 409,
  taken: 409,
  notOwnPassword: 409,
  oldToken: 409,
  /** Every port of SERVER_PORTS has a server. */
  portsFull: 409,
  /** Only for a server that stands still. */
  running: 409,
  /** Only for a server that is up. */
  notRunning: 409,
  starting: 409,
  /** Nobody plays there under this name. */
  offline: 409,
  /** There is no room for one more. */
  full: 409,
  /** Too little is free on the disk, missing says how many bytes. It can be 0, such as with too few free files. Only overall admins hear it. */
  noRoom: 409,
  /** The server has its invite links switched off. */
  linksOff: 409,
  /** Why the bot gets no link, see LinkWish in shared/bot.ts. */
  notTied: 409,
  whitelistOff: 409,
  noPublicUrl: 409,
  shutOut: 409,
  requestsFull: 409,
  noNamesLeft: 429,
  declined: 429,
  wait: 429,
  /** Too much to do, or something else happens to this server already. */
  busy: 503,
  mojangDown: 503,
  /** Nobody can tell whether the server runs. */
  noDocker: 503,
  /** Specula has no connection to the server right now. */
  noLine: 503,
  /** Both: the command went out, and nobody knows whether it ran. */
  noAnswer: 503,
  mayHaveRun: 503,
  /** This request to join was answered already, or it never was there. */
  gone: 410,
  /** A ban lasts, for the player or for who is behind them in Discord. */
  banned: 409,
  /** The server did not do it, and all is as before. */
  notTaken: 503,
} as const;
export type RefusalCode = keyof typeof STATUS;

/** Throw it anywhere in a route: it undoes the transaction and answers { error: code }, with waitFor in ms and missing in bytes when there is one. player: whom it is about, when the call named several. */
export class Refusal extends Error {
  readonly code: RefusalCode;
  readonly waitFor?: number;
  readonly player?: string;
  readonly missing?: number;
  constructor(code: RefusalCode, waitFor?: number, player?: string, missing?: number) {
    super(code);
    this.code = code;
    this.waitFor = waitFor;
    this.player = player;
    this.missing = missing;
  }
}

/** The browser gets short codes only. The text of an inner error can hold paths and names from the host, so only the log gets it, also when a library such as the Docker client sets its own status. failed hears of each: it can be a file on a full disk. */
export function errors(app: FastifyInstance, failed: (error: unknown) => void = () => {}) {
  app.setErrorHandler((error: FastifyError | Refusal | null, request, reply) => {
    if (error instanceof Refusal) return reply.code(STATUS[error.code]).send({ error: error.code, waitFor: error.waitFor, player: error.player, missing: error.missing });
    const status = error?.statusCode ?? 500;
    if (status >= 400 && status < 500 && error?.code?.startsWith("FST_")) return reply.code(status).send({ error: "invalid" });
    // The body never came whole. No error of ours, and strangers could fill the disk with it.
    if (error && error === request.raw.errored) return reply.code(400).send({ error: "invalid" });
    failed(error);
    request.log.error({ err: error, req: request });
    return reply.code(500).send({ error: "Something went wrong" });
  });
}
