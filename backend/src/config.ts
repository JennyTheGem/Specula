import { notBuilt } from "./notBuilt.ts";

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
  /** The one address that may connect and whose forwarded address counts. */
  trustedProxy: string | null;
  allowPlainHttp: boolean;
  /** As it was typed, empty when it is missing. Only secretBox.ts checks it. */
  secretKey: string;
};

/** Reads and checks the environment once. Throws a StartError. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new StartError("PORT has to be a number from 0 to 65535.");
  const host = env.HOST || "127.0.0.1";
  // Until the checks for everything beyond this computer are built, it stays on this computer.
  if (host !== "127.0.0.1" || env.PUBLISHED_ON || env.PUBLIC_URL || env.TRUSTED_PROXY || env.ALLOW_PLAIN_HTTP) notBuilt();
  return { port, host, publishedOn: host, dataDir: env.DATA_DIR || "../data", publicUrl: null, https: false, trustedProxy: null, allowPlainHttp: false, secretKey: env.SECRET_KEY || "" };
}
