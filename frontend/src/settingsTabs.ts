import type { SettingsTab } from "../../shared/activity.ts";
import type { ServerSettings } from "./api";

/** The tabs of a server's settings and what is saved on each. Discord has a page of its own. A new one needs its line here, its label in SettingsTab and its content in Form of ServerSettings.tsx. */
export const TABS = [
  { path: "", label: "general", sections: ["general", "maintenance"] },
  { path: "minecraft", label: "minecraft", sections: ["game", "rules"] },
  { path: "backups", label: "backups", sections: ["backups"] },
  { path: "schedule", label: "schedule", sections: ["schedule"] },
  { path: "countdown", label: "countdown", sections: ["announce"] },
  { path: "pages", label: "pages", sections: ["join", "status", "map", "report"] },
] as const satisfies { path: string; label: SettingsTab; sections: (keyof ServerSettings)[] }[];
export type Tab = (typeof TABS)[number];

/** The same for the activity log, with what is saved on the Discord page. */
export const SAVED_ON = [...TABS, { label: "discord", sections: ["discord"] }] as const;
