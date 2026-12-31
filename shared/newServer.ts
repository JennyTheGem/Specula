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

/** Whether it can be one that newServerId made. It becomes the name of a folder. */
export const isServerId = (id: string) => id.length <= 50 && /^[a-z\d]+(-[a-z\d]+)*$/.test(id) && !DEVICE.test(id);
