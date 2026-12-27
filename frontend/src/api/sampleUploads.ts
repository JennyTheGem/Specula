import { MEDIA_MB, mediaKind, type Media } from "./pageLook";

/** The uploaded files of each public page. It holds the saved one and the newest two, so undoing a change still finds the old one, and so does a save that runs while the next file arrives. */
export function createUploads() {
  const pages = new Map<string, Media[]>();
  const of = (page: string) => pages.get(page) ?? [];
  const keep = (page: string, wanted: (Media | null | undefined)[]) => {
    for (const media of of(page)) if (!wanted.includes(media)) URL.revokeObjectURL(media.url);
    pages.set(page, of(page).filter((media) => wanted.includes(media)));
  };
  return {
    of,
    keep,
    /** `current` is read once the file is, right before anything changes. */
    async add(page: string, file: File, current: () => Media | null): Promise<Media> {
      const kind = file.size > MEDIA_MB * 1_000_000 ? null : await mediaKind(file);
      if (!kind) throw new Error("Not a picture or video, or too big");
      const saved = current();
      const media: Media = { url: URL.createObjectURL(file), kind, name: file.name.slice(-100) };
      keep(page, [saved, of(page).at(-1)]);
      pages.set(page, [...of(page), media]);
      return media;
    },
  };
}
