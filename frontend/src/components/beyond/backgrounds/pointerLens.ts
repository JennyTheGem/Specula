"use client";

import { useEffect, useRef, type RefObject } from "react";
import { onAnyScroll, ownerDocument, ownerWindow } from "../dom";
import { sceneSizes, type Uniforms } from "./shader";

// Calibration knobs.
const CONFIG = {
    // Seconds to catch up with the pointer, and the quickest a prop can ask for.
    response: 0.4,
    minResponse: 0.02,
    // How fast the lens fades in or out against how fast it follows.
    fadeShare: 0.8,
    // Longest step, so a stall doesn't jump the lens.
    maxDt: 0.1,
    // Within this of the pointer (client px) and of its fade's end, the lens is at rest.
    restPx: 0.5,
    restHover: 0.002,
};

type Point = { x: number; y: number };
type Lens = Point & { pointer: Point | null; hover: number; last: number; busy: boolean };
type Rates = { follow: number; fade: number };

const idle: Uniforms = { uPointer: [0, 0], uHover: 0 };

const over = (box: DOMRect, p: Point | null): p is Point => !!p && p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom;

// One frame of the lens, eased after the pointer in client px so a scroll under
// a still pointer moves it right. Its place goes out in scene px, rows bottom up.
// `rest` hears when it comes to rest.
function frame(s: Lens, canvas: HTMLCanvasElement | null, rates: Rates, rest?: (busy: boolean) => void): Uniforms {
    const now = performance.now();
    const dt = s.last ? Math.min((now - s.last) / 1000, CONFIG.maxDt) : 0;
    s.last = now;
    const box = canvas?.getBoundingClientRect();
    if (!canvas || !box?.width || !box.height) return idle;
    const p = s.pointer;
    const inside = over(box, p);
    if (inside) {
        // Comes in where the pointer is, not gliding from where it last left.
        if (s.hover < 0.01) Object.assign(s, { x: p.x, y: p.y });
        const k = 1 - Math.exp(-dt * rates.follow);
        s.x += (p.x - s.x) * k;
        s.y += (p.y - s.y) * k;
    }
    s.hover += ((inside ? 1 : 0) - s.hover) * (1 - Math.exp(-dt * rates.fade));
    if (s.hover < 0.001) s.hover = 0;
    const settled = inside ? 1 - s.hover < CONFIG.restHover && Math.hypot(p.x - s.x, p.y - s.y) < CONFIG.restPx : s.hover === 0;
    if (settled && rest) {
        s.busy = false;
        rest(false);
    }
    // A two pass scene renders at its own size, not the canvas's.
    const [w, h] = sceneSizes.get(canvas) ?? [canvas.width, canvas.height];
    return {
        uPointer: [(s.x - box.left) * (w / box.width), (box.bottom - s.y) * (h / box.height)],
        uHover: s.hover,
    };
}

/**
 * The pointer for a shader background: `uPointer` (scene px, rows bottom up)
 * eases after it over `response` seconds and `uHover` fades 0 to 1 while it is
 * over the canvas. Call the returned function in `uniforms`. Off, it reports no pointer.
 * `rest` hears `true` when the pointer wakes a resting lens and `false` once it is at rest
 * again, so a scene that is otherwise still draws only while the lens moves or fades.
 */
export function usePointerLens(
    reacts: boolean,
    canvasRef: RefObject<HTMLCanvasElement | null>,
    response = CONFIG.response,
    rest?: (busy: boolean) => void,
): () => Uniforms {
    const follow = 1 / Math.max(CONFIG.minResponse, Number.isFinite(response) ? response : CONFIG.response);
    const rates = { follow, fade: follow * CONFIG.fadeShare };
    const lens = useRef<Lens>({ x: 0, y: 0, pointer: null, hover: 0, last: 0, busy: false });

    useEffect(() => {
        const s = lens.current;
        if (!reacts) {
            s.pointer = null;
            s.hover = 0;
            s.busy = false;
            return;
        }
        // A lit lens wakes on any change, so it lets go of a pointer that left.
        const poke = () => {
            if (!rest || s.busy) return;
            const box = canvasRef.current?.getBoundingClientRect();
            if (!(s.hover > 0 || (box && over(box, s.pointer)))) return;
            s.busy = true;
            // The first frame after rest steps from now, not from when it settled.
            s.last = 0;
            rest(true);
        };
        const move = (e: PointerEvent) => {
            s.pointer = { x: e.clientX, y: e.clientY };
            poke();
        };
        const leave = () => {
            s.pointer = null;
            poke();
        };
        // A lifted finger is gone; a mouse stays until it leaves the window.
        const up = (e: PointerEvent) => { if (e.pointerType !== "mouse") leave(); };
        const view = ownerWindow(canvasRef.current);
        const root = ownerDocument(canvasRef.current).documentElement;
        view.addEventListener("pointermove", move, { passive: true });
        view.addEventListener("pointerdown", move, { passive: true });
        view.addEventListener("pointerup", up);
        view.addEventListener("pointercancel", leave);
        root.addEventListener("pointerleave", leave);
        // A scroll moves the canvas under a still pointer.
        const unscroll = rest ? onAnyScroll(canvasRef.current, poke) : undefined;
        return () => {
            view.removeEventListener("pointermove", move);
            view.removeEventListener("pointerdown", move);
            view.removeEventListener("pointerup", up);
            view.removeEventListener("pointercancel", leave);
            root.removeEventListener("pointerleave", leave);
            unscroll?.();
            s.pointer = null;
        };
    }, [reacts, rest, canvasRef]);

    return () => (reacts ? frame(lens.current, canvasRef.current, rates, rest) : idle);
}
