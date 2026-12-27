export type Media = { url: string; kind: "image" | "video"; name: string };
/** How a public page looks. Without a background it keeps Specula's light. */
export type PageLook = { background: Media | null; form: "center" | "side" };

export const DEFAULT_PAGE_LOOK: PageLook = { background: null, form: "side" };

/** No svg, it can carry scripts. */
export const MEDIA_ACCEPT = ".png,.jpg,.jpeg,.webp,.avif,.gif,.mp4,.webm";
export const MEDIA_MB = 20;

const VIDEO_BRAND = /^(iso|mp4|avc1|M4V|dash|MSNV)/;

/** What a file really is, from its first bytes. Its name and type can lie. */
export async function mediaKind(file: Blob): Promise<Media["kind"] | null> {
  const text = String.fromCharCode(...new Uint8Array(await file.slice(0, 64).arrayBuffer()));
  if (/^(\x89PNG\r\n|\xff\xd8\xff|GIF8|RIFF.{4}WEBP)/s.test(text)) return "image";
  if (text.startsWith("\x1aE\xdf\xa3")) return text.includes("webm") ? "video" : null;
  if (text.slice(4, 8) !== "ftyp") return null;
  const brand = text.slice(8, 12);
  return /^avi[fs]$/.test(brand) ? "image" : VIDEO_BRAND.test(brand) ? "video" : null;
}

/** The look as strangers get it, without the file name from someone's computer. */
export const publicLook = ({ background, form }: PageLook): PageLook => ({
  background: background && { ...background, name: `background${/\.\w+$/.exec(background.name)?.[0] ?? ""}` },
  form,
});

/** Only a background that was uploaded for this page, never another address. */
export function checkPageLook({ background, form }: PageLook, uploaded: Media[]): PageLook {
  if (form !== "center" && form !== "side") throw new Error("The form is centred or at the side");
  const own = background && uploaded.find((media) => media.url === background.url);
  if (background && !own) throw new Error("Upload the background first");
  return { background: own ?? null, form };
}
