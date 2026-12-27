import type { Server } from "./api/types";

// The forms and the backend ask the same questions.

/** The text that says what is wrong with a server's name. */
export function nameProblem(name: string, others: Pick<Server, "name">[]) {
  const wanted = name.trim().toLowerCase();
  if (!wanted || wanted.length > 32) return "setup.serverNameError";
  return others.some((s) => s.name.toLowerCase() === wanted) ? "servers.nameTaken" : undefined;
}

const ADDRESS = /^(?:\[[\da-f:.]+\]|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)(?::(\d{1,5}))?$/iu;

/** A name or IP address, with or without a port. */
export function isAddress(address: string) {
  const match = address.length <= 255 ? ADDRESS.exec(address) : null;
  const port = Number(match?.[1] ?? 25565);
  return match !== null && port >= 1 && port <= 65535;
}
