import { checkJoinPage, DEFAULT_JOIN_PAGE, readJoinPage } from "./joinPage";
import { checkMapPage, DEFAULT_MAP_PAGE } from "./mapPage";
import type { Media } from "./pageLook";
import { checkReportPage, DEFAULT_REPORT_PAGE, readReportPage } from "./reportPage";
import { createUploads } from "./sampleUploads";
import { checkStatusPage, DEFAULT_STATUS_PAGE, readStatusPage } from "./statusPage";
import type { PublicPageName, ServerSettings, SettingsChanges } from "./types";

export type Pages = Pick<ServerSettings, "join" | "status" | "map" | "report">;

const FIRST: Pages = { join: DEFAULT_JOIN_PAGE, status: DEFAULT_STATUS_PAGE, map: DEFAULT_MAP_PAGE, report: DEFAULT_REPORT_PAGE };
const WITH_FILES: PublicPageName[] = ["join", "status"];

/** The public pages of each server, with their uploaded files. The caller asks for the right. */
export function createSamplePages() {
  const kept = new Map<string, Pages>([["survival", { ...FIRST, status: { ...FIRST.status, public: true } }]]);
  const uploads = createUploads();
  const of = (id: string): Pages => {
    const pages = kept.get(id) ?? FIRST;
    return { ...pages, join: readJoinPage(pages.join), status: readStatusPage(pages.status), report: readReportPage(pages.report) };
  };

  return {
    of,
    files: (id: string) => WITH_FILES.flatMap((page) => uploads.of(`${id}/${page}`)),
    /** The pages as they would be saved. Throws when something is wrong. */
    check(id: string, { join, status, map, report }: Pick<SettingsChanges, keyof Pages>): Partial<Pages> {
      const now = of(id);
      return {
        ...(join && { join: checkJoinPage({ ...now.join, ...join }, uploads.of(`${id}/join`)) }),
        ...(status && { status: checkStatusPage({ ...now.status, ...status }, uploads.of(`${id}/status`)) }),
        ...(map && { map: checkMapPage({ ...now.map, ...map }) }),
        ...(report && { report: checkReportPage({ ...now.report, ...report }) }),
      };
    },
    /** Lets the files in `before` go that a saved page no longer has. One that arrived since waits for the next save. */
    save(id: string, pages: Partial<Pages>, before: Media[]) {
      kept.set(id, { ...of(id), ...pages });
      for (const page of WITH_FILES) {
        const saved = pages[page];
        if (saved) uploads.keep(`${id}/${page}`, [saved.look.background, ...uploads.of(`${id}/${page}`).filter((media) => !before.includes(media))]);
      }
    },
    /** `allowed` throws when the right or the server is gone by the time the file is there. */
    async upload(id: string, page: PublicPageName, file: File, allowed: () => void) {
      if (!WITH_FILES.includes(page)) throw new Error("This page has no background");
      return uploads.add(`${id}/${page}`, file, () => {
        allowed();
        return of(id)[page].look.background;
      });
    },
    forget(id: string) {
      kept.delete(id);
      for (const page of WITH_FILES) uploads.keep(`${id}/${page}`, []);
    },
  };
}
