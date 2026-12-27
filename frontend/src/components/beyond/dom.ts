// Which document, window and root an element lives in. A component can be mounted in an iframe, a popout
// window or a shadow root, so it asks here instead of reading the global document and window (lint rule `own-document`).
// Call these from effects and handlers, never during render: a server has no document.

type Near = Node | null | undefined;

/** Whether there is a document at all: false on a server. For code that runs before anything is mounted. */
export const hasDocument = () => typeof document !== "undefined";

/** The document `node` lives in. Without a node the page's own, for work tied to no place: a scratch canvas, the page title. */
export const ownerDocument = (node?: Near): Document => (node?.nodeType === 9 ? (node as Document) : node?.ownerDocument) ?? document;

/** The window `node` is shown in. Its frames, observers, media queries and size are that window's, so they keep going when another one is hidden. */
export function ownerWindow(node?: Near): Window & typeof globalThis {
    const doc = ownerDocument(node);
    return doc === document ? window : (doc.defaultView ?? window);
}

const lookSources = new WeakMap<Document, Document>();

/** Says that the <html> of `copy`, such as a popout window, follows the one of `from`. */
export const copiesLookOf = (copy: Document, from: Document) => void lookSources.set(copy, from);

/** The document whose <html> takes a theme or a setting for `node`: its own, or the page a popout window copies. Written onto the copy, it would be lost. */
export function lookDocument(node?: Near): Document {
    const doc = ownerDocument(node);
    const from = lookSources.get(doc);
    return from ? lookDocument(from) : doc;
}

/** A link has a `host` too, so that alone does not tell. */
export const isShadowRoot = (node: Near): node is ShadowRoot => node?.nodeType === 11 && "host" in node;

/** The shadow root around `node`, else its document. Look up ids and the focused element here: neither reaches into a shadow root from outside. */
export function ownerRoot(node?: Near): Document | ShadowRoot {
    const root = node?.getRootNode();
    return isShadowRoot(root) ? root : ownerDocument(node);
}

/** The focused element as `node` sees it: in its own shadow root, else in its document. */
export const activeElement = (node?: Near): HTMLElement | null => ownerRoot(node).activeElement as HTMLElement | null;

/** The focused element itself, inside whatever shadow root it sits. */
export function deepActive(node?: Near): HTMLElement | null {
    let at = ownerDocument(node).activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return at as HTMLElement | null;
}

/** The parent element, or the host at the top of a shadow root. */
export const parentOf = (el: Element): Element | null => (isShadowRoot(el.parentNode) ? el.parentNode.host : el.parentElement);

/** True in or under an `inert` element, also across a shadow root. */
export function inInert(el: Element): boolean {
    for (let at: Element | null = el; at; at = parentOf(at)) if (at.hasAttribute("inert")) return true;
    return false;
}

/** `box.contains(node)`, also for a node in a shadow root inside the box. */
export function holds(box: Node, node: Near): boolean {
    for (let at = node; at; ) {
        if (box.contains(at)) return true;
        const root: Node = at.getRootNode();
        at = isShadowRoot(root) ? root.host : null;
    }
    return false;
}

/**
 * Calls `cb` on every scroll that can move `node`: the page's and any box's. Also one in a shadow root around it,
 * whose scrolls never reach the window. Returns the undo.
 */
export function onAnyScroll(node: Near, cb: (event: Event) => void): () => void {
    const targets: EventTarget[] = [ownerWindow(node)];
    for (let root = node?.getRootNode(); isShadowRoot(root); root = root.host.getRootNode()) targets.push(root);
    const options = { capture: true, passive: true };
    for (const target of targets) target.addEventListener("scroll", cb, options);
    return () => targets.forEach((target) => target.removeEventListener("scroll", cb, options));
}

export const MOVED_EVENT = "beymoved";

/** Tells whatever hangs from something in `el` that it stands somewhere else now, as after an entrance of its own. */
export const tellMoved = (el: Element | null) => el?.dispatchEvent(new CustomEvent(MOVED_EVENT, { bubbles: true, composed: true }));

/** The part of `node`'s window the user can see, without an on-screen keyboard, in the coordinates of getBoundingClientRect(). */
export function visibleArea(node?: Near): { left: number; top: number; width: number; height: number } {
    const view = ownerWindow(node);
    const v = view.visualViewport;
    return v
        ? { left: v.offsetLeft, top: v.offsetTop, width: v.width, height: v.height }
        : { left: 0, top: 0, width: view.innerWidth, height: view.innerHeight };
}

/** Whether nothing in `node`'s document has focus, as when the focused element was removed or went inert. False in an iframe the user is not in: focus is out in the page. */
export function focusLost(node?: Near): boolean {
    const doc = ownerDocument(node);
    if (doc.activeElement && doc.activeElement !== doc.body) return false;
    return doc === document || !doc.defaultView?.frameElement || doc.hasFocus();
}

/**
 * Hands focus back to `el` as the popup `from` (a selector) closes. No ring where a pointer was in use, which the popup
 * marks with data-bey-pointer: a browser can take focus set by a script for the keyboard's. Older ones still show it.
 */
export function focusBack(el: HTMLElement | null | undefined, from: string) {
    if (!el) return;
    const options: FocusOptions & { focusVisible?: boolean } = { preventScroll: true };
    if (ownerRoot(el).querySelector(`${from}[data-bey-pointer]`)) options.focusVisible = false;
    el.focus(options);
}

/** Screen px per layout px of `el`, not 1 in something scaled: divide a measured rect by it before it goes into CSS. Offsets come rounded, so under a px apart is 1. */
export function scaleOf(el: Element): number {
    const { offsetWidth: w, offsetHeight: h } = el as HTMLElement;
    const box = el.getBoundingClientRect();
    // The longer side rounds least.
    const [seen, laid] = w >= h ? [box.width, w] : [box.height, h];
    return laid && seen && Math.abs(seen - laid) >= 1 ? seen / laid : 1;
}

/** The element with this id where `node` lives. */
export const byId = (id: string, node?: Near): HTMLElement | null => ownerRoot(node).getElementById(id);

/** The text selection where `node` lives. Some browsers keep one per shadow root. */
export function selectionOf(node?: Near): Selection | null {
    const root = ownerRoot(node);
    return "getSelection" in root ? root.getSelection() : ownerDocument(node).getSelection();
}

/** What an event really hit. Outside a shadow root `event.target` is only the root's host. Read it while the event runs. */
export const eventTarget = (event: Event): Element | null => (event.composedPath()[0] ?? event.target) as Element | null;

/** Whether an event started in `box`, also from inside a shadow root in it or after its target was removed. Read it while the event runs. */
export const startedIn = (event: Event, box: Near): boolean => !!box && (event.composedPath().includes(box) || (isNode(event.target) && box.contains(event.target)));

// Every window has its own Element, so instanceof fails on one from an iframe or a popout.

export const isNode = (value: unknown): value is Node => !!value && typeof value === "object" && typeof (value as Node).nodeType === "number";

export const isElement = (value: unknown): value is Element => isNode(value) && value.nodeType === 1;

export const isHTMLElement = (value: unknown): value is HTMLElement => isElement(value) && value.namespaceURI === "http://www.w3.org/1999/xhtml";

/** Whether `value` is an HTML element of this kind: `isTag(node, "video")`. */
export const isTag = <K extends keyof HTMLElementTagNameMap>(value: unknown, tag: K): value is HTMLElementTagNameMap[K] =>
    isHTMLElement(value) && value.localName === tag;
