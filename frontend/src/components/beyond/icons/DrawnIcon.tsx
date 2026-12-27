"use client";

import { useEffect, useId, useRef, type ComponentProps, type CSSProperties } from "react";

import { useOnScreen, keyboardFocus } from "../animate/loopGate";
import { useReduceMotion } from "../animate/useReduceMotion";
import { ownerWindow } from "../dom";
import { useBeyondSettings } from "../settings/settings";
import { cx, useMergedRef } from "../utils";
import { dashesOf, durationOf, movesOf, tracksOf, type IconDrawing, type IconStyle, type Part, type Pose } from "./drawing";
import "./drawnIcon.css";

export type IconPlay = "hover" | "click" | "mount" | "loop" | "off";

export type DrawnIconProps = {
    /** A drawing from one of the packs. */
    icon: IconDrawing;
    /** The filled version. Switching turns one into the other. */
    filled?: boolean;
    /** The line version in dashes, for something switched off or not there yet. It holds still. For packs whose style has a `dash`. */
    dashed?: boolean;
    /** Any CSS colour. Default the text colour around it. */
    color?: string;
    /** The second colour, for packs that draw with two. Default a tint of the first. */
    accent?: string;
    /** Width and height: a number is px, a string any CSS length. Default 1.5em. */
    size?: number | string;
    /** Stroke width in the pack's own box, 24 for most. Default the pack's. */
    strokeWidth?: number;
    /** When it moves: as the control around it is hovered or focused, as it is clicked, once as it appears, over and over, or never. */
    play?: IconPlay;
    /** Times the normal speed. */
    speed?: number;
    /** Milliseconds between two rounds of a loop. */
    rest?: number;
    /** Plays it once more each time this changes, on top of `play`. */
    replay?: number | string;
    /** What a screen reader reads. Left out it is decorative. */
    label?: string;
} & Omit<ComponentProps<"svg">, "color" | "children">;

// The control an icon sits in: hovering or clicking any of it plays the icon.
const CONTROL = "a, button, label, summary, [role=button], [role=link], [role=menuitem], [role=option], [role=tab], [role=switch], [role=radio], [role=checkbox], [role=treeitem], [role=gridcell]";
// Room around the box that a cut-out group may still paint in while it moves.
const ROOM = 0.5;
// A longer timeout fires at once.
const LONGEST = 2 ** 31 - 1;

function play(svg: SVGSVGElement, icon: IconDrawing, rate: number): Animation[] {
    const moves = new Map(movesOf(icon.parts));
    return [...svg.querySelectorAll<SVGElement>("[data-move]")].flatMap((el) => {
        const move = moves.get(el.dataset.move!);
        if (!move) return [];
        // A brush stroke draws through its mask and moves as a whole, so its tracks go to two elements.
        const tracks = tracksOf(move).filter(({ frames }) => !el.dataset.tracks || (el.dataset.tracks === "draw") === "strokeDashoffset" in frames[0]);
        return tracks.map(({ frames, offsets }) => {
            const run = el.animate(
                frames.map((frame, i) => ({ ...frame, offset: offsets[i], easing: move.ease ?? icon.style.ease })),
                { duration: durationOf(move), delay: move.delay ?? 0, fill: "backwards" },
            );
            run.playbackRate = rate;
            return run;
        });
    });
}

const poseStyle = (pose: Pose | undefined, box: number) => {
    if (!pose) return undefined;
    const { x = 0, y = 0, rotate = 0, scale = 1, origin = [box / 2, box / 2] } = pose;
    return { "--bey-away-move": `${x}px ${y}px`, "--bey-away-turn": `${rotate}deg`, "--bey-away-scale": scale, transformOrigin: `${origin[0]}px ${origin[1]}px` } as CSSProperties;
};

type DrawProps = { parts: Part[]; at?: string; id: string; look: IconStyle; filled: boolean; cutting?: boolean; /** Stroke width of the dashed look. */ dashed?: number };

function Draw({ parts, at = "", id, look, filled, cutting = false, dashed }: DrawProps) {
    return parts.map((part, i) => {
        const key = `${at}${i}`;
        const { move, on } = part;
        const origin = move?.origin ?? [look.box / 2, look.box / 2];
        const attrs = move ? { "data-move": key, style: { transformOrigin: `${origin[0]}px ${origin[1]}px` } } : {};
        const paint = cutting ? "beyDrawnIcon__cut" : part.paint === "accent" ? "beyDrawnIcon__accent" : "beyDrawnIcon__main";
        const mask = `${id}m${key.replace(/\./g, "_")}`;
        let node;
        if (part.parts) {
            const inner = <Draw parts={part.parts} at={`${key}.`} id={id} look={look} filled={filled} cutting={cutting} dashed={dashed} />;
            const room = look.box * ROOM;
            node = (
                <g key={key} {...attrs}>
                    {part.cut ? (
                        <>
                            <mask id={mask} maskUnits="userSpaceOnUse" x={-room} y={-room} width={look.box + room * 2} height={look.box + room * 2}>
                                <rect x={-room} y={-room} width={look.box + room * 2} height={look.box + room * 2} fill="#fff" />
                                <Draw parts={part.cut} at={`${key}-`} id={id} look={look} filled={filled} cutting />
                            </mask>
                            <g mask={`url(#${mask})`}>{inner}</g>
                        </>
                    ) : inner}
                </g>
            );
        } else if (part.spine && move?.draw) {
            // The brush stroke shows through its own centre line, and that is what draws.
            node = (
                <g key={key} {...attrs} data-tracks="rest">
                    <mask id={mask} maskUnits="userSpaceOnUse" x={-look.box} y={-look.box} width={look.box * 3} height={look.box * 3}>
                        <path d={part.spine.d} pathLength={1} fill="none" stroke="#fff" strokeWidth={part.spine.width} strokeLinecap="round" strokeLinejoin="round" data-move={key} data-tracks="draw" />
                    </mask>
                    <path d={part.fill} className={`${paint} beyDrawnIcon__fill`} fillRule="nonzero" mask={`url(#${mask})`} />
                </g>
            );
        } else if (part.line) {
            node = (
                <path
                    key={key}
                    d={part.line}
                    opacity={part.shade}
                    pathLength={move?.draw && dashed === undefined ? 1 : undefined}
                    strokeDasharray={dashed === undefined ? undefined : dashesOf(look, dashed * (part.weight ?? 1))}
                    className={`${paint} beyDrawnIcon__line`}
                    {...attrs}
                    style={{ ...attrs.style, ...(part.weight === undefined ? undefined : { strokeWidth: `calc(var(--bey-icon-stroke) * ${part.weight})` }) }}
                />
            );
        } else {
            // A brush stroke may cross itself, which evenodd would cut open.
            node = <path key={key} d={part.fill} opacity={part.shade} className={`${paint} beyDrawnIcon__fill`} fillRule={part.spine ? "nonzero" : "evenodd"} {...attrs} />;
        }
        if (!on) return node;
        return (
            <g key={key} className="beyDrawnIcon__side" data-on={(on === "filled") === filled} style={poseStyle(part.away, look.box)}>
                {node}
            </g>
        );
    });
}

/**
 * An icon from a drawn pack. It carries a line and a filled version and turns one into the other,
 * and plays its own small animation. Under reduced motion it holds still and only fades.
 */
export default function DrawnIcon({ icon, filled: full = false, dashed = false, color, accent, size, strokeWidth, play: asked = "hover", speed = 1, rest = 900, replay, label, className, style, ref, ...others }: DrawnIconProps) {
    const { box, stroke, cap, join, crisp, dash } = icon.style;
    const inDashes = dashed && dash !== undefined;
    const filled = full && !inDashes;
    const when = inDashes ? "off" : asked;
    const own = useRef<SVGSVGElement>(null);
    const setOwn = useMergedRef(own, ref);
    const id = useId().replace(/[^\w-]/g, "");
    const reduceMotion = useReduceMotion();
    const { animationSpeed } = useBeyondSettings();
    const rate = Math.max(0.05, (speed > 0 ? speed : 1) * (animationSpeed > 0 ? animationSpeed : 1));
    const onScreen = useOnScreen(own);
    const looping = when === "loop" && onScreen;

    const again = useRef<() => void>(undefined);
    const runs = useRef<Animation[]>([]);
    const pace = useRef({ rate, rest });

    // A new speed goes to what is playing now, it does not start it over.
    useEffect(() => {
        pace.current = { rate, rest };
        for (const run of runs.current) run.playbackRate = rate;
    }, [rate, rest]);

    useEffect(() => {
        const svg = own.current;
        // An app's own tests run without Web Animations.
        if (!svg || typeof svg.animate !== "function" || reduceMotion || (when === "loop" && !looping)) return;
        const view = ownerWindow(svg);
        let timer = 0;
        let live = true;
        const start = () => {
            // Mid way it plays on: a second hover never cuts it back to the start.
            if (runs.current.some((run) => run.playState === "running")) return;
            // A replay in the pause takes the place of the round that was due, or two loops would run.
            view.clearTimeout(timer);
            const round = (runs.current = play(svg, icon, pace.current.rate));
            if (when !== "loop" || !round.length) return;
            Promise.all(round.map((run) => run.finished)).then(() => {
                if (live && runs.current === round) timer = view.setTimeout(start, Math.min(pace.current.rest, LONGEST));
            }, () => {});
        };
        again.current = start;
        const stop = () => {
            live = false;
            again.current = undefined;
            view.clearTimeout(timer);
            for (const run of runs.current) run.cancel();
        };
        if (when !== "hover" && when !== "click") {
            if (when !== "off") start();
            return stop;
        }
        const control = svg.closest(CONTROL) ?? svg;
        if (when === "click") {
            control.addEventListener("click", start);
            return () => {
                control.removeEventListener("click", start);
                stop();
            };
        }
        const onFocus = (event: Event) => { if (keyboardFocus(event.target)) start(); };
        control.addEventListener("pointerenter", start);
        control.addEventListener("focusin", onFocus);
        return () => {
            control.removeEventListener("pointerenter", start);
            control.removeEventListener("focusin", onFocus);
            stop();
        };
    }, [icon, when, looping, reduceMotion]);

    const seen = useRef(replay);
    useEffect(() => {
        if (seen.current === replay) return;
        seen.current = replay;
        again.current?.();
    }, [replay]);

    return (
        <svg
            ref={setOwn}
            viewBox={`0 0 ${box} ${box}`}
            className={cx("beyDrawnIcon", className)}
            data-pack={icon.style.pack}
            role={label ? "img" : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
            focusable="false"
            strokeLinecap={cap}
            strokeLinejoin={join}
            shapeRendering={crisp ? "crispEdges" : undefined}
            style={{
                "--bey-icon-stroke": strokeWidth ?? stroke,
                ...(accent ? { "--bey-icon-accent": accent, "--bey-icon-accent-opacity": 1 } : undefined),
                ...(color ? { color } : undefined),
                ...(size === undefined ? undefined : { width: size, height: size }),
                ...style,
            } as CSSProperties}
            {...others}
        >
            <Draw parts={icon.parts} id={id} look={icon.style} filled={filled} dashed={inDashes ? strokeWidth ?? stroke : undefined} />
        </svg>
    );
}
