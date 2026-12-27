export const MAX_COMMANDS = 12;
export const MAX_NAME = 24;
/** The limit of the command line. */
export const MAX_LINE = 1000;

/** As the command line sends it. */
export const tidyCommand = (text: string) => text.trim().replace(/^\//, "");
/** A tidied command as it goes back into a field. One of a mod can keep a slash of its own, typed as "//wand". */
export const asTyped = (command: string) => (command.startsWith("/") ? `/${command}` : command);

export type CommandValues = { id?: string; name: string; command: string };
export type CommandProblem = "name" | "taken" | "command" | "full" | "gone";

const isLine = (text: unknown, max: number) => typeof text === "string" && text !== "" && text.length <= max && !/[\p{Cc}\u2028\u2029]/u.test(text);

/** What keeps it from being saved, for the form and the backend. An id changes that command, without one it is new. */
export function commandProblem(saved: { id: string; name: string }[], { id, name, command }: CommandValues): CommandProblem | null {
  if (!isLine(typeof name === "string" ? name.trim() : name, MAX_NAME)) return "name";
  if (!isLine(typeof command === "string" ? tidyCommand(command) : command, MAX_LINE)) return "command";
  if (id === undefined && saved.length >= MAX_COMMANDS) return "full";
  if (id !== undefined && !saved.some((other) => other.id === id)) return "gone";
  return saved.some((other) => other.id !== id && other.name.toLowerCase() === name.trim().toLowerCase()) ? "taken" : null;
}
