// The commands behind the buttons of a console, the same rules in the form and the backend.
import { lineProblem, tidyCommand } from "./command.ts";
import { canBeSeen, plain } from "./text.ts";

export const MAX_COMMANDS = 12;
export const MAX_NAME = 24;
/** Letters that fit into the command line. Fewer can be too long as well, see lineProblem. */
export const MAX_LINE = 1000;

export type CommandValues = { id?: string; name: string; command: string };
export type CommandProblem = "name" | "taken" | "command" | "long" | "full" | "gone";

/** One line that people can see, without anything that turns it around. */
const isName = (name: unknown) => typeof name === "string" && name.trim().length <= MAX_NAME && canBeSeen(name) && plain(name, MAX_NAME) === name.trim();

/** What keeps it from being saved, for the form and the backend. An id changes that command, without one it is new. */
export function commandProblem(saved: { id: string; name: string }[], { id, name, command }: CommandValues): CommandProblem | null {
  if (!isName(name)) return "name";
  const line = typeof command === "string" ? tidyCommand(command) : command;
  const problem = lineProblem(line) ?? (line.length > MAX_LINE ? "long" : null);
  if (problem) return problem;
  if (id === undefined && saved.length >= MAX_COMMANDS) return "full";
  if (id !== undefined && !saved.some((other) => other.id === id)) return "gone";
  return saved.some((other) => other.id !== id && other.name.toLowerCase() === name.trim().toLowerCase()) ? "taken" : null;
}
