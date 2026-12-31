/** Where anyone can report a player, without Discord. */
export type ReportPage = { public: boolean };
export const DEFAULT_REPORT_PAGE: ReportPage = { public: false };

/** What a stranger gets. It says nothing about players or reports. */
export type PublicReportPage = { name: string; accent: string | null; icon: string | null };
/** by and player are Minecraft names, both only typed. */
export type TypedReport = { by: string; player: string; text: string };

/** Off for settings saved before the page existed. */
export const readReportPage = (saved?: Partial<ReportPage>): ReportPage => ({ ...DEFAULT_REPORT_PAGE, ...saved });

export function checkReportPage(page: ReportPage): ReportPage {
  if (typeof page.public !== "boolean") throw new Error("A switch is on or off");
  return { public: page.public };
}
