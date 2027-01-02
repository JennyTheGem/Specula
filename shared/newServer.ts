/** Windows takes these for devices, so no folder can have such a name there. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/;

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
  for (let n = 2; DEVICE.test(id) || wasUsed(id); n++) id = `${base}-${n}`;
  return id;
}

/** In GB. With less nothing is left beside the game for Java itself. */
export const LEAST_MEMORY = 2;
/** In GB, for Specula and the system beside all servers. */
export const OWN_MEMORY = 1.5;

/** Whether newServerId can have made it: at most 32 letters and a number. It becomes the name of a folder and of a container. */
export const isServerId = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && /^[a-z\d]+(-[a-z\d]+)*$/.test(value) && !DEVICE.test(value);
