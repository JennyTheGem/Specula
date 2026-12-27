import { eventTarget, ownerWindow } from "../dom";

// Browsers without scrollend: this long after the last scroll event, scrolling has stopped.
const REST_MS = 150;

/** What the user is doing to a scroller. */
export type Hold = {
    /** A scroll is on its way. Set by the owner's scroll listener, which knows its own scrolls. */
    moving: boolean;
    touching: boolean;
    /** The scrollbar is held. */
    bar: boolean;
};

/** Keeps `touching` and `bar` of `hold` up to date, and says when scrolling may have stopped. Call `wait` on every scroll. */
export function watchHold(s: HTMLElement, target: HTMLElement | Window, hold: Hold, { horizontal = false, onInput, onRest }: { horizontal?: boolean; onInput?: () => void; onRest: () => void }) {
    const ends = "onscrollend" in ownerWindow(s);
    let timer = 0;
    const wait = () => {
        clearTimeout(timer);
        if (!ends) timer = window.setTimeout(onRest, REST_MS);
    };
    const release = (e: Event) => {
        hold.touching = (e as TouchEvent).touches?.length > 0;
        if (!hold.touching && hold.moving) wait();
    };
    const input = (e: Event) => {
        onInput?.();
        if (e.type === "touchstart") {
            hold.touching = true;
            // A long drag unmounts the row under the finger, and the end of the touch then goes to that row alone.
            for (const type of ["touchend", "touchcancel"]) eventTarget(e)?.addEventListener(type, release, { once: true });
        }
        const { clientX, clientY } = e as PointerEvent;
        const at = s.getBoundingClientRect();
        hold.bar = e.type === "pointerdown" && e.target === s && (horizontal ? clientY >= at.top + s.clientTop + s.clientHeight : clientX >= at.left + s.clientLeft + s.clientWidth || clientX < at.left + s.clientLeft);
    };
    const first = { passive: true, capture: true };
    target.addEventListener("scrollend", onRest, { passive: true });
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) target.addEventListener(type, input, first);
    for (const type of ["touchend", "touchcancel"]) target.addEventListener(type, release, first);
    const stop = () => {
        target.removeEventListener("scrollend", onRest);
        for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) target.removeEventListener(type, input, first);
        for (const type of ["touchend", "touchcancel"]) target.removeEventListener(type, release, first);
        clearTimeout(timer);
        hold.moving = hold.touching = hold.bar = false;
    };
    return { wait, stop };
}
