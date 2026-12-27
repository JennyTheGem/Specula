"use client";

import { useEffect, useRef, type RefObject } from "react";
import { ownerWindow } from "../../dom";

// What is used of ImageDecoder, which older DOM types do not know.
type Frame = CanvasImageSource & { displayWidth: number; displayHeight: number; duration: number | null; close(): void };
type Decoder = {
    completed: Promise<void>;
    tracks: { ready: Promise<void>; selectedTrack: { frameCount: number; repetitionCount: number } | null };
    decode(options: { frameIndex: number }): Promise<{ image: Frame }>;
    close(): void;
};
type DecoderClass = new (init: { data: ArrayBuffer; type: string }) => Decoder;

export type GifFrames = {
    /** The frame to draw now. Null until the first is decoded, or where the browser cannot: draw the <img> then. */
    frame: () => Frame | null;
    run: (on: boolean) => void;
    close: () => void;
};

// Browsers show a frame of 10 ms or less for this long, since old GIFs carry no real time.
const SHORT = 10;
const SHORT_SHOWN = 100;
const timeOf = (frame: Frame) => {
    const ms = (frame.duration ?? 0) / 1000;
    return ms > SHORT ? ms : SHORT_SHOWN;
};

/** Plays a GIF frame by frame for a canvas, which only ever gets the first frame of an <img>. Loads on the first run, holds two frames at most. `view` is the window it shows in, whose timers keep time while another one is hidden. */
export function gifFrames(src: string, view: Window, crossOrigin?: "anonymous" | "use-credentials"): GifFrames {
    const abort = new AbortController();
    let decoder: Decoder | null = null;
    let started = false;
    let on = false;
    let shown: Frame | null = null;
    let next: Frame | null = null;
    let index = -1;
    let plays = 0;
    let timer = 0;
    // When the next frame is due, or the time left to it while held.
    let due = 0;

    // Blocked, not found or broken: what shows stays, the last good frame or the <img>.
    const stop = () => {
        decoder?.close();
        decoder = null;
    };
    const close = () => {
        abort.abort();
        view.clearTimeout(timer);
        shown?.close();
        next?.close();
        shown = next = null;
        stop();
    };

    // The next frame, decoded ahead, until the file has played as often as it says.
    const ahead = async () => {
        const track = decoder?.tracks.selectedTrack;
        if (!decoder || !track) return;
        if (index + 1 >= track.frameCount) {
            if (track.frameCount < 2 || ++plays > track.repetitionCount) return;
            index = -1;
        }
        const { image } = await decoder.decode({ frameIndex: ++index });
        if (abort.signal.aborted) return image.close();
        next = image;
        plan();
    };
    const turn = () => {
        timer = 0;
        const now = performance.now();
        const time = timeOf(next!);
        // A little late is made up for. The first one, and one after a stall, gets its full time.
        due = (!shown || now - due > time ? now : due) + time;
        shown?.close();
        shown = next;
        next = null;
        ahead().catch(stop);
    };
    const plan = () => {
        if (on && next && !timer) timer = view.setTimeout(turn, Math.max(0, due - performance.now()));
    };

    const load = async () => {
        const Decode = (globalThis as { ImageDecoder?: DecoderClass }).ImageDecoder;
        if (!Decode) return;
        const file = await fetch(src, { signal: abort.signal, credentials: crossOrigin === "use-credentials" ? "include" : "same-origin" });
        if (!file.ok) return;
        const type = (file.headers.get("content-type") ?? "").split(";")[0].trim();
        const data = await file.arrayBuffer();
        if (abort.signal.aborted) return;
        decoder = new Decode({ data, type: type.startsWith("image/") ? type : "image/gif" });
        await Promise.all([decoder.tracks.ready, decoder.completed]);
        await ahead();
    };

    return {
        frame: () => shown,
        run(next) {
            if (next === on || abort.signal.aborted) return;
            on = next;
            const now = performance.now();
            due = on ? now + due : Math.max(0, due - now);
            view.clearTimeout(timer);
            timer = 0;
            if (on && !started) {
                started = true;
                load().catch(stop);
            } else plan();
        },
        close,
    };
}

/** The frames of the GIF at `src` for a canvas in `near`, null for anything else. They move while `running`. */
export function useGifFrames(src: string | null, running: boolean, near: RefObject<Element | null>, crossOrigin?: "anonymous" | "use-credentials"): RefObject<GifFrames | null> {
    const ref = useRef<GifFrames | null>(null);
    useEffect(() => {
        if (src === null) return;
        const frames = (ref.current = gifFrames(src, ownerWindow(near.current), crossOrigin));
        return () => {
            frames.close();
            ref.current = null;
        };
    }, [src, crossOrigin, near]);
    useEffect(() => {
        ref.current?.run(running);
    }, [running, src, crossOrigin]);
    return ref;
}
