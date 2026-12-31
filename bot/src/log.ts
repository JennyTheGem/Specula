// The only place in the bot that writes, a lint rule keeps it so.

export const say = (text: string) => console.log(text);
/** For what whoever runs Specula has to change. */
export const complain = (text: string) => console.error(text);

const WORD = /^[A-Za-z]\w{0,39}$/;
function plainWord(value: unknown) {
  if (typeof value === "number") return String(value);
  // discord.js writes the code into the name: DiscordAPIError[50001].
  const word = typeof value === "string" ? value.replace(/ ?\[\w{1,40}\]$/, "") : "";
  return WORD.test(word) ? word : null;
}

/** All of an error that anyone gets to read. Its text, address, body and cause can hold the token, the secret or a link. */
export function wordsOf(error: unknown) {
  const read = (field: string) => {
    try {
      return plainWord((error as Record<string, unknown> | null)?.[field]);
    } catch {
      return null;
    }
  };
  const named = ["code", "status", "method"].map((field) => [field, read(field)]).filter(([, word]) => word !== null);
  return [read("name") ?? "Error", ...named.map((pair) => pair.join(" "))].join(", ");
}

/** what is a sentence of ours without its dot. */
export const writeError = (what: string, error: unknown) => console.error(`${what} (${wordsOf(error)}).`);

/** What nobody caught ends the process, and Node never writes it out itself. */
export function catchAll() {
  const end = (error: unknown) => {
    writeError("The bot stops because of an error nobody expected", error);
    process.exit(1);
  };
  process.on("uncaughtException", end).on("unhandledRejection", end);
}
