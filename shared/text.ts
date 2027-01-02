// Rules for typed text, the same in the forms and the backend.

const cut = (text: string, max: number) =>
  Array.from(text.trim().slice(0, 2 * max))
    .slice(0, max)
    .join("")
    .trimEnd();
/** Without what turns the text around it. Arabic and Hebrew need none of these, and keep their own marks. */
export const unturned = (text: string) => text.replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
/** One line of plain text, at most max characters. An emoji can be two UTF-16 units. */
export const plain = (text: string, max: number) => cut(unturned(text).replace(/[\p{Cc}\u2028\u2029]+/gu, " "), max);
/** The same, but line breaks stay. */
export const plainLines = (text: string, max: number) => cut(unturned(text).replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/(?:(?!\n)\p{Cc})+/gu, " "), max);

/** False for text that only has spaces, control and invisible characters. */
export const canBeSeen = (text: string) => /[^\p{Cc}\p{Cf}\p{Cs}\p{M}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\ufffc]/u.test(text);

/** One line someone typed, empty when nothing of it can be seen. */
export function ownLine(typed: string, max: number) {
  const line = plain(typed, max);
  return canBeSeen(line) ? line : "";
}

/** What people see of a name: two that only differ in invisible characters or in the kind of spaces look the same. */
export const lookOf = (name: string) =>
  name
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}\ufffc]/gu, "")
    .normalize("NFC")
    .replace(/[\s\u2800]+/g, " ")
    .trim()
    .toLowerCase();

/** The text that says what is wrong with a server's name. */
export function nameProblem(name: string, others: { name: string }[]) {
  // With its letters turned around it would read as another name.
  if (!canBeSeen(name) || name.trim().length > 32 || /\p{Cc}/u.test(name.trim()) || name !== unturned(name)) return "setup.serverNameError";
  const wanted = lookOf(name);
  return others.some((s) => lookOf(s.name) === wanted) ? "servers.nameTaken" : undefined;
}

/** Three parts with dots between them. Only Discord knows whether it works. */
export const isBotToken = (token: unknown) => typeof token === "string" && token.length <= 200 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token);
