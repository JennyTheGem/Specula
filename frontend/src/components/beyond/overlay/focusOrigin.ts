import { hasDocument, ownerRoot, parentOf } from "../dom";

// Where focus came from lately, newest last, per document or shadow root, so a trap whose content took focus
// on mount still knows the opener.
const logs = new WeakMap<Node, (HTMLElement | null)[]>();

/** Starts keeping track where `node` lives. Portal calls it before its content can take focus. */
export function watchFocus(node?: Node | null) {
    const root = ownerRoot(node);
    if (logs.has(root)) return;
    const came: (HTMLElement | null)[] = [];
    logs.set(root, came);
    root.addEventListener("focusin", (e) => {
        came.push((e as FocusEvent).relatedTarget as HTMLElement | null);
        if (came.length > 8) came.shift();
    }, true);
}
if (hasDocument()) watchFocus();

// What takes focus for a panel that is gone by the time a dialog hands it back, such as the trigger of a menu.
type Opened = { opener: () => HTMLElement | null; open: () => boolean };
const panels = new WeakMap<Node, Opened>();

/** Names what opened `panel`. `open` is false from the moment it closes, also while it still fades out. */
export const openedBy = (panel: HTMLElement, opener: Opened["opener"], open: Opened["open"]) => void panels.set(panel, { opener, open });

/** The panel around `el`, as openedBy() described it. */
export function panelOf(el: HTMLElement | null): Opened | undefined {
    for (let at: Element | null = el; at; at = parentOf(at)) if (panels.has(at)) return panels.get(at);
}

/** The newest place focus came from outside `container`; null (the body) counts as one. */
export function focusOrigin(container: HTMLElement): HTMLElement | null {
    const came = logs.get(ownerRoot(container)) ?? [];
    for (let i = came.length - 1; i >= 0; i--) if (!came[i] || !container.contains(came[i])) return came[i];
    return null;
}
