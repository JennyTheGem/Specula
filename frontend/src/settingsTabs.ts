import type { ServerSettings } from "./api";

/** The tabs of a server's settings and what is saved on each. A new one needs its line here and its content in Form of ServerSettings.tsx. */
export const TABS = [
  { path: "", label: "general", sections: ["general"] },
  { path: "minecraft", label: "minecraft", sections: ["game", "rules"] },
  { path: "backups", label: "backups", sections: ["backups"] },
  { path: "schedule", label: "schedule", sections: ["schedule"] },
  { path: "countdown", label: "countdown", sections: ["announce"] },
  { path: "discord", label: "discord", sections: ["discord"] },
  { path: "pages", label: "pages", sections: ["join", "status", "map"] },
] as const satisfies { path: string; label: string; sections: (keyof ServerSettings)[] }[];
export type Tab = (typeof TABS)[number];
