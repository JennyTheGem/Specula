// One shared polite live region per document, and an assertive one for what cannot wait.
//
// A status message cannot live inside the control it belongs to: descendant text
// joins that control's accessible name, so a failed Save would start announcing
// itself as "Save Failed". It also cannot be a per-component region, or a page
// with forty buttons carries forty live regions.
//
// BeyondProvider puts both regions in the page as it mounts and takes them out again: some screen
// readers miss the first message of a region added together with it. Without a provider the first message adds one.

import { hasDocument, ownerDocument, ownerWindow } from "../dom";

export type Politeness = "polite" | "assertive";

type Batch = { lines: string[]; at: number; done: boolean };
type Live = { held: number; regions: Partial<Record<Politeness, HTMLElement>>; batches: Partial<Record<Politeness, Batch>> };

const lives = new Map<Document, Live>();
// How long a batch waits for its frame before a new one starts.
const STALE_MS = 250;
// How long the regions stay after the last provider when a message has only just been sent.
const LINGER_MS = 1000;
// Inline as well as .sr-only: a popout may not have the stylesheet.
const HIDDEN = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0";

function liveOf(doc: Document): Live {
    // A closed popout is let go.
    for (const known of lives.keys()) if (!known.defaultView) lives.delete(known);
    let live = lives.get(doc);
    if (!live) lives.set(doc, (live = { held: 0, regions: {}, batches: {} }));
    return live;
}

// At the end of the body, never in a shadow root or a dialog: the one place a modal leaves alone.
function ensureRegion(doc: Document, politeness: Politeness): HTMLElement {
    const { regions } = liveOf(doc);
    const existing = regions[politeness];
    if (existing?.isConnected) return existing;
    const region = doc.createElement("div");
    region.setAttribute("role", politeness === "assertive" ? "alert" : "status");
    region.setAttribute("aria-live", politeness);
    region.className = "sr-only";
    region.style.cssText = HIDDEN;
    doc.body.appendChild(region);
    return (regions[politeness] = region);
}

const pending = ({ batches }: Live) => Object.values(batches).some((batch) => !batch.done && Date.now() - batch.at < STALE_MS);

/** Puts both live regions in the document `near` is in, until every holder let go. BeyondProvider calls it. */
export function holdLiveRegions(near?: Node | null): () => void {
    const doc = ownerDocument(near);
    const live = liveOf(doc);
    live.held++;
    ensureRegion(doc, "polite");
    ensureRegion(doc, "assertive");
    let released = false;
    return () => {
        if (released) return;
        released = true;
        live.held--;
        const drop = () => {
            // Another provider may have taken over.
            if (live.held > 0 || lives.get(doc) !== live) return;
            // "Signed out", said as the route swaps its provider, is still read.
            if (pending(live)) return void window.setTimeout(drop, LINGER_MS);
            Object.values(live.regions).forEach((region) => region.remove());
            lives.delete(doc);
        };
        drop();
    };
}

// A screen reader reads the window in use, so a message goes to an iframe or a popout that has focus.
function documentFor(near?: Node | null): Document {
    const own = near && ownerDocument(near);
    // A closed popout or a removed iframe has no window left, so nobody would hear it there.
    if (own?.defaultView) return own;
    const page = ownerDocument();
    return [...lives.keys()].reverse().find((doc) => doc !== page && doc.defaultView && doc.hasFocus()) ?? page;
}

/**
 * Announce a transient message to assistive technology.
 *
 * The text is cleared first: repeating the same string into a live region is a
 * no-op in most screen readers, so failing twice in a row would be announced once.
 * "assertive" interrupts the screen reader: keep it for errors.
 * `near` is the control it is about, for one that may sit in an iframe or a popout without its own BeyondProvider.
 */
export function announce(message: string, politeness: Politeness = "polite", near?: Node | null): void {
    if (!hasDocument()) return;
    const doc = documentFor(near);
    const node = ensureRegion(doc, politeness);
    const { batches } = liveOf(doc);
    const now = Date.now();
    // Messages before the next frame are read together, each on its own line, a repeat once.
    const open = batches[politeness];
    let batch: Batch;
    if (open && !open.done && now - open.at < STALE_MS) {
        batch = open;
        if (batch.lines.at(-1) !== message) batch.lines.push(message);
    } else {
        // A batch whose frame never came (a hidden tab) is left behind for a new one.
        batch = { lines: [message], at: now, done: false };
        batches[politeness] = batch;
        node.textContent = "";
    }
    // A frame, not a microtask: the clear has to be observed as its own mutation.
    // Every call asks for one, and the first to come writes the whole batch.
    // reduce-motion: a frame between clearing and writing the live region, nothing moves
    ownerWindow(doc).requestAnimationFrame(() => {
        if (batch.done || batches[politeness] !== batch || !node.isConnected) return;
        batch.done = true;
        node.replaceChildren(...batch.lines.map((text) => {
            const line = doc.createElement("div");
            line.textContent = text;
            return line;
        }));
    });
}
