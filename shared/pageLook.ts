// How a public page of a server looks, for the pages and the backend.
export type Media = { url: string; kind: "image" | "video"; name: string };
/** How a public page looks. Without a background it keeps Specula's light. */
export type PageLook = { background: Media | null; form: "center" | "side" };

export const DEFAULT_PAGE_LOOK: PageLook = { background: null, form: "side" };

/** Only a background that was uploaded for this page, never another address. */
export function checkPageLook({ background, form }: PageLook, uploaded: Media[]): PageLook {
  if (form !== "center" && form !== "side") throw new Error("The form is centred or at the side");
  const own = background === null ? null : uploaded.find(({ url }) => url === background.url);
  if (own === undefined) throw new Error("Upload the background first");
  return { background: own, form };
}

/** The look as strangers get it, without the file name from someone's computer. */
export const publicLook = ({ background, form }: PageLook): PageLook => ({
  background: background && { ...background, name: `background${/\.\w+$/.exec(background.name)?.[0] ?? ""}` },
  form,
});
