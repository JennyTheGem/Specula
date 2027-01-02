import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import { addressForm } from "./auth/limits.ts";
import { PORTS_RULE, readPorts } from "./docker/settings.ts";
import type { Ports } from "./docker/template.ts";

/** Stops the start. Its text is one plain sentence for whoever runs Specula. */
export class StartError extends Error {}

/** There a command that repairs something is another one. */
export const isInDocker = () => existsSync("/.dockerenv");

/** The environment, checked. An empty value counts as not set. */
export type Config = {
  port: number;
  /** Where the process listens. */
  host: string;
  /** The address people can reach, host unless set. */
  publishedOn: string;
  dataDir: string;
  /** Scheme, name and port, such as https://specula.example.org. Null: only this computer. */
  publicUrl: string | null;
  /** Whether publicUrl is https: decides cookie names, Secure and HSTS. */
  https: boolean;
  /** The one address that may connect, in the form of addressForm. The address it forwards counts with a publicUrl that is not opensHere. */
  trustedProxy: string | null;
  allowPlainHttp: boolean;
  /** As it was typed, empty when it is missing. Only secretBox.ts checks it. */
  secretKey: string;
  /** Where the Discord bot connects, see bot/door.ts. */
  botPort: number;
  botHost: string;
  /** As it was typed, empty when it is missing. Only bot/door.ts checks it. */
  botSecret: string;
  /** Where the Docker helper listens. Null: there is none, such as in development. */
  helperSocket: string | null;
  /** Each Minecraft server gets one of them. */
  serverPorts: Ports;
};

/** Whether only this computer reaches it. An address without the brackets of a URL. */
const staysHere = (host: string) => host === "localhost" || /^(127\..*|::1)$/.test(addressForm(host));

/** Whether a PUBLIC_URL leads to this computer only. There is no proxy with people behind it then, so nobody's word about an address counts. scripts/docker.mjs asks it too. */
export function opensHere(publicUrl: string) {
  const url = URL.canParse(publicUrl) ? new URL(publicUrl) : null;
  return url !== null && url.href === `${url.origin}/` && url.protocol === "http:" && staysHere(url.hostname.replace(/^\[|\]$/g, ""));
}

/** Whether it is every address of this machine. */
const isAnywhere = (host: string) => ["0.0.0.0", "::"].includes(addressForm(host));

/** Whether it belongs to this machine or a private network, those of Docker too. */
const isPrivate = (host: string) => /^((127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\.|::1$|f[cd][\da-f]{2}:)/.test(addressForm(host));

/** Reads and checks the environment once. Throws a StartError. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const read = (name: string) => env[name]?.trim() ?? "";

  const portOf = (name: string, otherwise: string) => {
    const value = read(name) || otherwise;
    if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) throw new StartError(`${name} has to be a number from 0 to 65535.`);
    return Number(value);
  };
  const port = portOf("PORT", "8080");
  const listensOn = (name: string, otherwise: string) => {
    const value = read(name) || otherwise;
    if (value !== "localhost" && !isIP(value)) throw new StartError(`${name} has to be an IP address of this machine, such as 127.0.0.1.`);
    return value;
  };
  const host = listensOn("HOST", "127.0.0.1");
  const publishedOn = listensOn("PUBLISHED_ON", host);

  const url = readUrl(read("PUBLIC_URL"));
  const https = url?.protocol === "https:";
  const allowed = read("ALLOW_PLAIN_HTTP");
  if (!["", "no", "yes"].includes(allowed)) throw new StartError("ALLOW_PLAIN_HTTP has to be yes or no.");
  const allowPlainHttp = allowed === "yes";
  if (allowPlainHttp && (!url || https)) throw new StartError("ALLOW_PLAIN_HTTP=yes needs a PUBLIC_URL that starts with http://.");
  if (!https && !allowPlainHttp) {
    if (!staysHere(publishedOn)) throw new StartError("Specula would be open to others without encryption: set a PUBLIC_URL that starts with https://, or keep PUBLISHED_ON (or HOST) at 127.0.0.1.");
    if (url && !opensHere(url.href)) throw new StartError("PUBLIC_URL has to start with https://, or ALLOW_PLAIN_HTTP=yes lets passwords travel without encryption.");
  }

  const proxy = read("TRUSTED_PROXY");
  if (proxy && !isIP(proxy)) throw new StartError("TRUSTED_PROXY has to be the one exact IP address of your proxy, not a range, a name or a list.");
  if (https && !proxy) throw new StartError("A PUBLIC_URL that starts with https:// needs TRUSTED_PROXY, the IP address of the proxy in front of Specula.");

  if (https && isAnywhere(publishedOn)) throw new StartError("Strangers could go around your proxy: set PUBLISHED_ON (or HOST) to the one address of this machine that the proxy calls, such as 127.0.0.1.");

  const botPort = portOf("BOT_PORT", "8081");
  const botHost = read("BOT_HOST") || "127.0.0.1";
  if (!isIP(botHost) || !isPrivate(botHost)) throw new StartError("BOT_HOST has to be the one IP address of this machine that the Discord bot calls: 127.0.0.1 or one of a private network, because nothing is encrypted there.");
  const botSecret = env.BOT_SECRET || "";
  // Windows would let both listen there.
  if (botSecret && botPort === port && port !== 0) throw new StartError("BOT_PORT has to be another port than PORT.");

  const helperSocket = read("HELPER_SOCKET");
  // Longer ones the system cuts off.
  if (helperSocket && (!isAbsolute(helperSocket) || Buffer.byteLength(helperSocket) > 107)) throw new StartError("HELPER_SOCKET has to be the full path of the Docker helper's socket, such as /run/specula/helper.sock.");

  const serverPorts = readPorts(read("SERVER_PORTS") || "25565-25599");
  if (!serverPorts) throw new StartError(PORTS_RULE);
  const publishedPort = portOf("PUBLISHED_PORT", String(port));
  if (publishedPort >= serverPorts.from && publishedPort <= serverPorts.to) throw new StartError("PORT lies inside SERVER_PORTS, so a Minecraft server could get the port of Specula: change one of them.");

  return { port, host, publishedOn, dataDir: env.DATA_DIR || "../data", publicUrl: url?.origin ?? null, https, trustedProxy: proxy ? addressForm(proxy) : null, allowPlainHttp, secretKey: env.SECRET_KEY || "", botPort, botHost, botSecret, helperSocket: helperSocket || null, serverPorts };
}

function readUrl(value: string): URL | null {
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`) throw new StartError("PUBLIC_URL has to be only scheme, name and port, such as https://specula.example.org.");
  return url;
}
