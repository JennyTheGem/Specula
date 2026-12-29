import type { ServerType } from "./contract.ts";

/** What a new server can be. A small list until the full table with loader, Java and image is there. */
export const SERVER_TYPES: ServerType[] = ["Fabric", "NeoForge", "Forge", "Vanilla"];
/** Newest first. */
export const MINECRAFT_VERSIONS = ["26.4.1", "1.21.11", "1.20.1"];

/** The id of a new server, from its name: "Survival 2" becomes "survival-2", with a number behind it while that one was used before. Only a to z, digits and dashes. */
export function newServerId(name: string, wasUsed: (id: string) => boolean): string {
  const words = name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .slice(0, 32)
    .toLowerCase()
    .split(/[\s_-]+/);
  const base = words.filter(Boolean).join("-") || "server";
  let id = base;
  for (let n = 2; wasUsed(id); n++) id = `${base}-${n}`;
  return id;
}
