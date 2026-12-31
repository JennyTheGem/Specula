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
