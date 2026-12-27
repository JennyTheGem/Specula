"use client";

// client-only: one registry for the page. A second one in the server's copy of this module would stay empty.
import { isDev } from "../utils";
// Iconify resolver, local only. Icons are downloaded at build time by
// `npx @uplift-beyond/beyondui icons` and resolved from a registry the app fills in, so a
// running app never talks to api.iconify.design: an EU install may not hand a
// visitor's IP to a third-party CDN just to draw a glyph.
//
// The library deliberately does not glob the icon folder itself: the folder's
// location is the app's choice. The app globs its own folder and calls
// registerIcons(); the CLI prints that call when it installs core.
//
// White is baked into the downloaded files so `.icon-img` --icon-brightness tinting
// keeps working. A colored icon is not a different file: Icon masks the same white
// SVG and paints the color behind it.

const LOCAL = new Map<string, string>();

// An empty SVG: a name that resolves to nothing costs its own box and not a
// broken-image mark.
const MISSING = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2024%2024'/%3E";

// A bare name has no set here: beyondui.json picks it, and the CLI saves it under the bare name.
/** Drops the "iconify" prefix and its colon, lowercases, and turns spaces into dashes. */
export function normalizeIconId(name: string): string {
    const raw = name.startsWith("iconify:") ? name.slice("iconify:".length) : name;
    return raw.toLowerCase().trim().replace(/\s+/g, "-");
}

// Accepts either an id ("mdi:plus") or the file path an
// import.meta.glob hands back ("./generated/icons/mdi--plus.svg"),
// so an app can pass the glob result through untouched. Only the first "--" is the
// set separator: an own icon's file name may hold one too ("brand--logo--dark.svg").
// An icon of a pack has three parts, "beyond--<pack>--<name>.svg", and a slash in its id.
function keyToId(key: string): string {
    if (key.startsWith("beyond:")) return normalizeIconId(key);
    const base = (key.split("/").pop() ?? key).replace(/\.svg$/, "");
    const [, pack, name] = /^beyond--(.+?)--(.+)$/.exec(base) ?? [];
    return normalizeIconId(pack ? `beyond:${pack}/${name}` : base.replace("--", ":"));
}

/** Fill the registry. Call once at startup with the app's bundled icon urls. */
export function registerIcons(icons: Record<string, string>): void {
    for (const [key, url] of Object.entries(icons)) LOCAL.set(keyToId(key), url);
}

/** The bundled url, or undefined when this icon was never downloaded. */
export function lookupIconSrc(name: string): string | undefined {
    return LOCAL.get(normalizeIconId(name));
}

const warned = new Set<string>();

export function resolveIconSrc(name: string): string {
    const id = normalizeIconId(name);
    const local = LOCAL.get(id);
    if (local) return local;
    if (isDev && !warned.has(id)) {
        warned.add(id);
        // The build-time fetch discovers static `iconify:` and `beyond:` literals; a name it
        // cannot see (a template, a config value) goes in beyondui.json icons.include.
        console.warn(`[icons] "${id}" is not registered, rendering blank. Use the literal or list it in beyondui.json icons.include, then run npx @uplift-beyond/beyondui icons.`);
    }
    return MISSING;
}
