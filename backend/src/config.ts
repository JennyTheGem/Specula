import { isIP } from "node:net";
import { addressForm } from "./auth/limits.ts";

/** Stops the start. Its text is one plain sentence for whoever runs Specula. */
export class StartError extends Error {}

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
  /** The one address that may connect and whose forwarded address counts, in the form of addressForm. */
  trustedProxy: string | null;
  allowPlainHttp: boolean;
  /** As it was typed, empty when it is missing. Only secretBox.ts checks it. */
  secretKey: string;
};

/** Whether only this computer reaches it. An address without the brackets of a URL. */
const staysHere = (host: string) => host === "localhost" || /^(127\..*|::1)$/.test(addressForm(host));

/** Whether it is every address of this machine. */
const isAnywhere = (host: string) => ["0.0.0.0", "::"].includes(addressForm(host));

/** Reads and checks the environment once. Throws a StartError. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const read = (name: string) => env[name]?.trim() ?? "";

  const port = read("PORT") || "8080";
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) throw new StartError("PORT has to be a number from 0 to 65535.");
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
    if (url && !staysHere(url.hostname.replace(/^\[|\]$/g, ""))) throw new StartError("PUBLIC_URL has to start with https://, or ALLOW_PLAIN_HTTP=yes lets passwords travel without encryption.");
  }

  const proxy = read("TRUSTED_PROXY");
  if (proxy && !isIP(proxy)) throw new StartError("TRUSTED_PROXY has to be the one exact IP address of your proxy, not a range, a name or a list.");
  if (https && !proxy) throw new StartError("A PUBLIC_URL that starts with https:// needs TRUSTED_PROXY, the IP address of the proxy in front of Specula.");

  if (https && isAnywhere(publishedOn)) throw new StartError("Strangers could go around your proxy: set PUBLISHED_ON (or HOST) to the one address of this machine that the proxy calls, such as 127.0.0.1.");

  return { port: Number(port), host, publishedOn, dataDir: env.DATA_DIR || "../data", publicUrl: url?.origin ?? null, https, trustedProxy: proxy ? addressForm(proxy) : null, allowPlainHttp, secretKey: env.SECRET_KEY || "" };
}

function readUrl(value: string): URL | null {
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`) throw new StartError("PUBLIC_URL has to be only scheme, name and port, such as https://specula.example.org.");
  return url;
}
