/** Calls to others that an admin can switch off, each on its own and for the whole install. All are on until someone does. skins: faces from Mojang. versions: whether there is a newer Specula. */
export const CALLS = ["skins", "versions"] as const;
export type Call = (typeof CALLS)[number];
export type Calls = Record<Call, boolean>;
