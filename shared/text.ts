// Rules for typed text, the same in the forms and the backend.

const cut = (text: string, max: number) =>
  Array.from(text.trim().slice(0, 2 * max))
    .slice(0, max)
    .join("")
    .trimEnd();
/** Without what turns the text around it. Arabic and Hebrew need none of these, and keep their own marks. */
const unturned = (text: string) => text.replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
/** One line of plain text, at most max characters. An emoji can be two UTF-16 units. */
export const plain = (text: string, max: number) => cut(unturned(text).replace(/[\p{Cc}\u2028\u2029]+/gu, " "), max);
/** The same, but line breaks stay. */
export const plainLines = (text: string, max: number) => cut(unturned(text).replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/(?:(?!\n)\p{Cc})+/gu, " "), max);

/** False for text that only has spaces, control and invisible characters. */
export const canBeSeen = (text: string) => /[^\p{Cc}\p{Cf}\p{Cs}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u.test(text);

/** The text that says what is wrong with a server's name. */
export function nameProblem(name: string, others: { name: string }[]) {
  const wanted = name.trim().toLowerCase();
  if (!wanted || wanted.length > 32 || /\p{Cc}/u.test(wanted)) return "setup.serverNameError";
  return others.some((s) => s.name.toLowerCase() === wanted) ? "servers.nameTaken" : undefined;
}

/** Three parts with dots between them. Only Discord knows whether it works. */
export const isBotToken = (token: unknown) => typeof token === "string" && token.length <= 200 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token);
