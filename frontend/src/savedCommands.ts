import { lineProblem, tidyCommand } from "../../shared/command.ts";

export { asTyped, lineProblem, tidyCommand } from "../../shared/command.ts";

export const MAX_COMMANDS = 12;
export const MAX_NAME = 24;
/** Letters that fit into the command line. Fewer can be too long as well, see lineProblem. */
export const MAX_LINE = 1000;

export type CommandValues = { id?: string; name: string; command: string };
export type CommandProblem = "name" | "taken" | "command" | "long" | "full" | "gone";

const isLine = (text: unknown, max: number) => typeof text === "string" && text !== "" && text.length <= max && !/[\p{Cc}\u2028\u2029]/u.test(text);

/** What keeps it from being saved, for the form and the backend. An id changes that command, without one it is new. */
export function commandProblem(saved: { id: string; name: string }[], { id, name, command }: CommandValues): CommandProblem | null {
  if (!isLine(typeof name === "string" ? name.trim() : name, MAX_NAME)) return "name";
  const line = typeof command === "string" ? tidyCommand(command) : command;
  const problem = lineProblem(line) ?? (line.length > MAX_LINE ? "long" : null);
  if (problem) return problem;
  if (id === undefined && saved.length >= MAX_COMMANDS) return "full";
  if (id !== undefined && !saved.some((other) => other.id === id)) return "gone";
  return saved.some((other) => other.id !== id && other.name.toLowerCase() === name.trim().toLowerCase()) ? "taken" : null;
}
