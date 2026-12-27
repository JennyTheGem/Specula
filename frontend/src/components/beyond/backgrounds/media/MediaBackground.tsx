"use client";

import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type Ref } from "react";
import { cancelThrottledFrame, createFrameThrottle, onPixelRatioChange, requestThrottledFrame, shareOf, useRunning } from "../loop";
import { isTag, ownerWindow } from "../../dom";
import { cx, useMergedRef } from "../../utils";
import { useGifFrames } from "./gifFrames";
import { mediaKindOf, type MediaKind } from "./kind";
import "./mediaBackground.css";

export type MediaBackgroundProps = {
    /** The image, GIF or video. A GIF moves where the browser can decode its frames, on https and from your own origin or one that
     *  sends CORS headers. Anywhere else it shows its first frame. */
    src: string;
    /** Guessed from the extension when left out. mediaKindOf is exported. */
    kind?: MediaKind;
    /** How the media fills the box, as `object-fit`. */
    fit?: CSSProperties["objectFit"];
    /** Which part stays visible when the media is cropped, as object-position ("center", "50% 20%"). The poster uses it too. */
    position?: string;
    /** How far it is darkened, 0 to 1, so the app on top stays readable. */
    dim?: number;
    /** Blur in CSS pixels. At 0 no filter is set at all. */
    blur?: number;
    /** Frame cap for a video or GIF. */
    fps?: number;
    /** Share of the pixels the box can show, 0 to 1. Lower it to save battery. A file is never scaled up, and a still image below
     *  1 is drawn once into a canvas. */
    resolution?: number;
    /** Holds the current frame. Reduce motion and a hidden tab hold it too. */
    paused?: boolean;
    /** Video speed, 0.5 for a slower ambient loop. */
    playbackRate?: number;
    /** An image shown while the media loads, and kept if it fails. Fades out on the first frame. */
    poster?: string;
    /** The first frame is ready. */
    onLoad?: () => void;
    /** The media could not be loaded or decoded. The poster stays, if there is one. */
    onError?: () => void;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children" | "onLoad" | "onError">;

type MediaStatus = "loading" | "ready" | "error";

// A picture or a looping video behind the app, dimmed and blurred to taste.
// A video or GIF decodes offscreen and is painted into a canvas by a loop this
// owns: a <video> paints whenever it has a frame, so there is nowhere else to
// hang the frame cap, the resolution clamp or reduce motion. A still image at
// full resolution costs nothing per frame and is composited directly; below it,
// it is drawn into the canvas once.
export default function MediaBackground({
    src,
    kind,
    fit = "cover",
    position,
    dim = 0,
    blur = 0,
    fps = 30,
    resolution = 1,
    paused = false,
    playbackRate = 1,
    poster,
    onLoad,
    onError,
    className,
    style,
    ref,
    ...rest
}: MediaBackgroundProps) {
    const sourceRef = useRef<HTMLVideoElement | HTMLImageElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const setHost = useMergedRef(hostRef, ref);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const type = kind ?? mediaKindOf(src);
    const share = shareOf(resolution);
    const drawn = type !== "image" || share < 1;
    const animated = type !== "image";
    // A looping background is exactly the decorative animation reduce motion
    // means, so it holds on the frame it had instead.
    const running = useRunning(paused, hostRef);
    const gif = useGifFrames(type === "gif" ? src : null, running, hostRef);
    // Kept with its file, so a new src or kind starts at loading without an effect.
    const file = `${type} ${src}`;
    const [loaded, setLoaded] = useState<{ file: string; status: MediaStatus }>({ file, status: "loading" });
    const status = loaded.file === file ? loaded.status : "loading";
    const settled = useRef<string | null>(null);
    const settle = (next: MediaStatus) => {
        if (settled.current === file) return;
        settled.current = file;
        setLoaded({ file, status: next });
        (next === "ready" ? onLoad : onError)?.();
    };
    const ready = () => settle("ready");
    const failed = () => settle("error");

    // A server rendered or cached file can finish before React listens.
    useEffect(() => {
        const el = sourceRef.current;
        if (isTag(el, "video") ? el.readyState >= 2 : el?.complete && el.naturalWidth > 0) ready();
        // An image counts only on load: an SVG with no intrinsic size reads naturalWidth 0 too.
        else if (isTag(el, "video") && el.error) failed();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [src, type]);

    useEffect(() => {
        const el = sourceRef.current;
        // Out of range throws, and a new src resets the rate to the default one.
        if (isTag(el, "video") && playbackRate > 0) el.defaultPlaybackRate = el.playbackRate = Math.min(Math.max(playbackRate, 0.0625), 16);
    }, [playbackRate, src, type]);

    useEffect(() => {
        const el = sourceRef.current;
        if (!(isTag(el, "video"))) return;
        // Muted autoplay is always allowed, but a refusal must not throw.
        if (running) void el.play().catch(() => {});
        else el.pause();
    }, [running, src]);

    // The decoder and buffered ranges would otherwise linger until a deferred
    // GC, and the canvas would keep its backing store. Keyed on the kind and the
    // canvas, not the src: cleanups run after the commit, so they would strip the new src.
    useEffect(() => {
        const source = sourceRef.current;
        const canvas = canvasRef.current;
        return () => {
            if (isTag(source, "video")) {
                source.pause();
                // StrictMode runs this on a still mounted element, which keeps its src.
                if (!source.isConnected) {
                    source.removeAttribute("src");
                    source.load();
                }
            }
            if (canvas) canvas.width = canvas.height = 0;
        };
    }, [type, drawn]);

    useEffect(() => {
        const source = sourceRef.current;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!source || !canvas || !ctx) return;

        const throttle = createFrameThrottle(fps, canvas);
        let raf = 0;

        const sizeOf = (): [number, number] => isTag(source, "video")
            ? [source.videoWidth, source.videoHeight]
            : [source.naturalWidth, source.naturalHeight];

        // The canvas is scaled into the box by CSS, so a 4K file in a 1080p box
        // only needs the pixels the box can show. `cover` overflows one axis, so
        // the larger ratio is the one to size for. The share applies on top.
        let cap = 1;
        const measure = () => {
            const [sw, sh] = sizeOf();
            const box = canvas.parentElement;
            if (!sw || !sh || !box) return;
            cap = Math.min(1, Math.max(box.clientWidth / sw, box.clientHeight / sh) * (ownerWindow(canvas).devicePixelRatio || 1));
        };

        // Below HAVE_CURRENT_DATA there is no frame and drawImage would throw.
        const paint = () => {
            if (isTag(source, "video") && source.readyState < 2) return;
            const [sw, sh] = sizeOf();
            if (!sw || !sh) return;
            const q = cap * share;
            const w = Math.max(1, Math.round(sw * q));
            const h = Math.max(1, Math.round(sh * q));
            // Assigning either clears the canvas, so only on a real change.
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
            // Resizing resets the context, and the default smoothing aliases a big step down.
            ctx.imageSmoothingQuality = "high";
            const frame = gif.current?.frame();
            // A decoded frame can be clear where the last one was not.
            if (frame) ctx.clearRect(0, 0, w, h);
            ctx.drawImage(frame ?? source, 0, 0, w, h);
        };

        const remeasure = () => { measure(); paint(); };
        // Paused still wants a picture, so one frame is drawn outside the loop too.
        remeasure();
        const loadEvent = isTag(source, "video") ? "loadeddata" : "load";
        source.addEventListener(loadEvent, remeasure);
        const ro = new (ownerWindow(canvas).ResizeObserver)(remeasure);
        if (canvas.parentElement) ro.observe(canvas.parentElement);
        const unwatchRatio = onPixelRatioChange(remeasure, canvas);
        // A still image has one frame, so it needs no loop.
        if (running && animated) raf = requestThrottledFrame(throttle, function loop(now) {
            const due = throttle(now) !== null;
            raf = requestThrottledFrame(throttle, loop);
            if (due) paint();
        });

        return () => {
            cancelThrottledFrame(raf);
            source.removeEventListener(loadEvent, remeasure);
            ro.disconnect();
            unwatchRatio();
        };
    }, [running, src, type, drawn, animated, fps, share, gif]);

    // At blur 0 the variables stay unset and the CSS drops the filter: a filter
    // costs its own render surface whatever its value.
    const vars = {
        "--bey-media-fit": fit,
        ...(position && { "--bey-media-position": position }),
        "--bey-media-dim": Math.min(Math.max(dim, 0), 1),
        ...(blur > 0 && {
            "--bey-media-blur": `${blur}px`,
            // Blur samples past the edges and would show the page through them,
            // so the layer grows just enough to keep them off screen.
            "--bey-media-scale": 1 + blur / 120,
        }),
    } as CSSProperties;

    return (
        <div
            aria-hidden="true"
            {...rest}
            ref={setHost}
            className={cx("beyMedia", blur > 0 && "beyMediaBlurred", className)}
            data-status={status}
            style={{ ...vars, ...style }}
        >
            {drawn ? (
                <>
                    {/* preload="auto" is what makes the paused case paint: a video
                        that is never played only reaches HAVE_METADATA otherwise,
                        so `loadeddata` never fires and the canvas stays empty. */}
                    {type === "video"
                        ? <video ref={(el) => { sourceRef.current = el; }} className="beyMediaSource" src={src} preload="auto" loop muted playsInline disablePictureInPicture onLoadedData={ready} onError={failed} />
                        : <img ref={(el) => { sourceRef.current = el; }} className={cx("beyMediaSource", animated && "beyMediaSourceAnimated")} src={src} alt="" onLoad={ready} onError={failed} />}
                    <canvas ref={canvasRef} className="beyMediaLayer" />
                </>
            ) : (
                <img ref={(el) => { sourceRef.current = el; }} className="beyMediaLayer" src={src} alt="" draggable={false} onLoad={ready} onError={failed} />
            )}
            {poster && <img className="beyMediaLayer beyMediaPoster" src={poster} alt="" draggable={false} />}
            <div className="beyMediaDim" />
        </div>
    );
}
