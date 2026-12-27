export type MediaKind = "image" | "gif" | "video";

const VIDEO = /\.(mp4|webm|ogv|mov|m4v)(?:[?#]|$)|^data:video\//i;
const GIF = /\.gif(?:[?#]|$)|^data:image\/gif/i;

export const mediaKindOf = (src: string): MediaKind => VIDEO.test(src) ? "video" : GIF.test(src) ? "gif" : "image";
