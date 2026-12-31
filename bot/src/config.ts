/** Stops the start. Its text is one plain sentence for whoever runs Specula. */
export class StartError extends Error {}

/** secret opens the door of the backend, url is where it is, only scheme, name and port. */
export type Config = { secret: string; url: string };

/** All the bot takes from its environment. Throws a StartError. */
export function readConfig(env: Record<string, string | undefined>): Config {
  if (env.SECRET_KEY) throw new StartError("SECRET_KEY is in the environment of the bot, and it must never have that one: give it only BOT_SECRET and BACKEND_URL.");

  const secret = env.BOT_SECRET ?? "";
  const bytes = Buffer.from(secret, "base64");
  // Node reads broken base64 too, so it has to give the same text again.
  if (bytes.length !== 32 || bytes.toString("base64") !== secret) throw new StartError(`BOT_SECRET is ${secret ? "not 32 bytes in base64" : "missing"}: the bot needs the same one as the backend, "npm run make-key" makes it.`);

  const typed = env.BACKEND_URL?.trim() || "http://127.0.0.1:8081";
  const url = URL.canParse(typed) ? new URL(typed) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`) throw new StartError("BACKEND_URL has to be only scheme, name and port, such as http://127.0.0.1:8081.");
  return { secret, url: url.origin };
}
