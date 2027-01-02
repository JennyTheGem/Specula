import type { SignedIn } from "../../../shared/contract.ts";
import { isPlayerName } from "../playerName";
import { asTyped } from "../../../shared/command";
import { call, path } from "./call";
import { NotBuiltError } from "./confirm";
import { createPower } from "./power";
import { connect } from "./stream";
import type { Api, Typed } from "./types";

/** The backend cannot do this yet. The test has the list, whoever builds one takes it off there. */
const notBuilt = () => Promise.reject(new NotBuiltError());
/** What cannot exist yet, such as a public page. */
const none = () => Promise.resolve(null);

const power = createPower(connect);

/** The backend takes a code only as text. */
const withCode = ({ code }: Typed) => (code === null ? {} : { code });

/** The backend. What it does not have yet fails with a NotBuiltError and is never made up. */
export const createRealApi = (): Api => ({
  session: () => call("GET", "/api/session"),
  async signIn(name, password) {
    power.drop();
    return call("POST", "/api/session", { name, password });
  },
  async signInCode(code) {
    power.drop();
    let clockOff = 0;
    const answer = await call<SignedIn | null>("POST", "/api/session/code", { code }, (at) => (clockOff = Math.abs(Date.now() - at) || 0));
    return answer ?? { status: "wrong", clockOff };
  },
  confirmPassword: (account, typed) => call("POST", "/api/session/confirm", { account, password: typed.password, ...withCode(typed) }),
  signOut: () => call("DELETE", "/api/session"),
  sessions: () => call("GET", "/api/sessions"),
  endSession: async (id) => call("DELETE", path`/api/sessions/${id}`),
  endOtherSessions: () => call("DELETE", "/api/sessions"),
  changePassword: (account, current, next) => call("POST", "/api/session/password", { account, current: current.password, next, ...withCode(current) }),
  setMinecraftName: (name) => call("PUT", "/api/session/minecraftName", { name }),

  setupAccess: () => call("GET", "/api/setup"),
  sendSetupCode: (code) => call("POST", "/api/setup/code", { code }),
  setupInfo: () => call("GET", "/api/setup/info"),
  finishSetup: (values) => call("POST", "/api/setup", values),

  accounts: () => call("GET", "/api/accounts"),
  addAccount: (values) => call("POST", "/api/accounts", values),
  changeAccount: async (id, values) => call("PATCH", path`/api/accounts/${id}`, values),
  removeAccount: async (id) => call("DELETE", path`/api/accounts/${id}`),
  handOver: (id, typed) => call("POST", "/api/owner", { id, password: typed.password, ...withCode(typed) }),
  giveOwner: (id, typed) => call("POST", "/api/owners", { id, password: typed.password, ...withCode(typed) }),
  takeOwner: (id, typed) => call("POST", "/api/owners/take", { id, password: typed.password, ...withCode(typed) }),
  giveUpOwner: (account, typed) => call("POST", "/api/owners/giveUp", { account, password: typed.password, ...withCode(typed) }),
  activity({ server, person, groups }, before) {
    const asked = Object.entries({ server, person, groups: groups?.join(), before }).filter((one): one is [string, string] => one[1] !== undefined);
    return call("GET", `/api/activity?${new URLSearchParams(asked)}`);
  },

  calls: () => call("GET", "/api/calls"),
  saveCalls: (changes) => call("PATCH", "/api/calls", changes),

  addServer: ({ name, type, version, memory }) => call("POST", "/api/servers", { name, type, version, memory }),
  removeServer: async (id) => call("DELETE", path`/api/servers/${id}`),

  connect: power.connect,
  start: power.start,
  stop: power.stop,
  restart: power.restart,
  setRestartAfterCrash: async (id, on) => call("PUT", path`/api/servers/${id}/restartAfterCrash`, { on }),

  command: async (id, text) => call("POST", path`/api/servers/${id}/command`, { command: asTyped(text) }),
  saveCommand: async (id, values) => call("POST", path`/api/servers/${id}/commands`, values),
  removeCommand: async (id, commandId) => call("DELETE", path`/api/servers/${id}/commands/${commandId}`),

  settings: async (id) => call("GET", path`/api/servers/${id}/settings`),
  saveSettings: async (id, changes) => call("PATCH", path`/api/servers/${id}/settings`, changes),

  maintenance: async (id) => call("GET", path`/api/servers/${id}/maintenance`),
  startMaintenance: async (id, changes, kick) => call("PUT", path`/api/servers/${id}/maintenance`, { ...changes, kick }),
  endMaintenance: async (id) => call("DELETE", path`/api/servers/${id}/maintenance`),

  allow: async (id, player, back, page) => call("PUT", path`/api/servers/${id}/whitelist/${player}` + (back ? "?back=1" : page ? "?page=1" : "")),
  disallow: async (id, player) => call("DELETE", path`/api/servers/${id}/whitelist/${player}`),
  kick: async (id, player, reason) => call("POST", path`/api/servers/${id}/players/${player}/kick`, { reason }),
  ban: async (id, player, reason, lasts = null, inDiscord = null, page) => call("PUT", path`/api/servers/${id}/bans/${player}` + (page ? "?page=1" : ""), { reason, lasts, inDiscord }),
  unban: async (id, player) => call("DELETE", path`/api/servers/${id}/bans/${player}`),
  deop: async (id, player) => call("DELETE", path`/api/servers/${id}/operators/${player}`),
  player: async (id, name) => call("GET", path`/api/servers/${id}/players/${name}`),
  playHours: async (id) => call("GET", path`/api/servers/${id}/playHours`),
  answerRequest: async (id, requestId, accept) => call("POST", path`/api/servers/${id}/requests/${requestId}`, { accept }),

  backupLink: async (id, backupId) => (await call<{ address: string }>("POST", path`/api/servers/${id}/backups/${backupId}/download`)).address,
  deleteBackup: async (id, backupId) => call("DELETE", path`/api/servers/${id}/backups/${backupId}`),

  discord: () => call("GET", "/api/discord"),
  setDiscordToken: (token) => call("PUT", "/api/discord/token", { token }),
  removeDiscordToken: () => call("DELETE", "/api/discord/token"),

  face: (name) => (isPlayerName(name) ? path`/api/faces/${name}` : null),
  status: none,
  map: none,
  reportPage: none,
  invite: async (token) => call("GET", path`/api/join/${token}`),
  joinAnswer: async (token) => call("GET", path`/api/join/answer/${token}`),
  makeLink: async (id, plan) => call("POST", path`/api/servers/${id}/links`, plan),
  endLink: async (id, linkId) => call("DELETE", path`/api/servers/${id}/links/${linkId}`),
  requestJoin: async (token, name, note) => call("POST", path`/api/join/${token}`, { name, note }),

  plan: notBuilt,
  cancelPlan: notBuilt,
  announce: notBuilt,
  forgetPlayer: notBuilt,
  uploadMod: notBuilt,
  switchMod: notBuilt,
  removeMod: notBuilt,
  createBackup: notBuilt,
  restoreBackup: notBuilt,
  closeReport: notBuilt,
  report: notBuilt,
  uploadBackground: notBuilt,
});
