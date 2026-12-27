import { eventTarget, ownerDocument } from "../dom";

// Travel before a release over a row picks it, so a plain click never does.
export const DRAG_MIN = 4;

/**
 * Press on a trigger that opens a list, drag onto a row matching `rows` and release: clicks that row.
 * Released anywhere else, or closer than DRAG_MIN px to the press, nothing happens.
 */
export function dragToSelect(event: { clientX: number; clientY: number; pointerId?: number; currentTarget: Element }, rows: string) {
    const { clientX, clientY, pointerId, currentTarget } = event;
    // A pen captures the pointer, which would pin the release to the trigger.
    if (pointerId !== undefined && currentTarget.hasPointerCapture?.(pointerId)) currentTarget.releasePointerCapture(pointerId);
    const doc = ownerDocument(currentTarget);
    const end = (up: PointerEvent) => {
        doc.removeEventListener("pointerup", end);
        doc.removeEventListener("pointercancel", end);
        if (up.type !== "pointerup" || Math.hypot(up.clientX - clientX, up.clientY - clientY) < DRAG_MIN) return;
        eventTarget(up)?.closest?.<HTMLElement>(rows)?.click();
    };
    doc.addEventListener("pointerup", end);
    doc.addEventListener("pointercancel", end);
}
