import { ownerDocument, ownerWindow } from "../dom";
import { dashesOf, durationOf, tracksOf, type IconDrawing, type Move, type Part } from "./drawing";

export type IconSvgOptions = {
    filled?: boolean;
    /** The line version in dashes, standing still, for packs that have one. */
    dashed?: boolean;
    /** Any CSS colour. Default currentColor, so inline SVG takes the text colour around it. */
    color?: string;
    /** The second colour. Default a tint of the first. */
    accent?: string;
    /** Width and height in px. */
    size?: number;
    /** Stroke width in the pack's box. Default the pack's. */
    strokeWidth?: number;
    /** Plays its animation over and over, as CSS inside the file. */
    animated?: boolean;
    /** Times the normal speed. */
    speed?: number;
    /** Milliseconds between two rounds. */
    rest?: number;
};

const TINT = 0.3;
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const round = (n: number) => Math.round(n * 1000) / 1000;
const css = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** An icon as the text of an SVG file, in one version and with your colours written in. */
export function iconSvg(icon: IconDrawing, { filled: full = false, dashed = false, color = "currentColor", accent, size, strokeWidth, animated: moves = false, speed = 1, rest = 900 }: IconSvgOptions = {}): string {
    const { box, stroke, cap, join, crisp, ease, pack } = icon.style;
    const width = strokeWidth ?? stroke;
    const inDashes = dashed && icon.style.dash !== undefined;
    const filled = full && !inDashes, animated = moves && !inDashes;
    const rate = speed > 0 ? speed : 1;
    // Two icons in one page may not share an id: it names all that a mask or a keyframe depends on.
    const id = `${pack}-${icon.name}${filled ? "-filled" : inDashes ? "-dashed" : ""}${width === stroke ? "" : `-w${width}`}${animated ? `-r${rest * rate}` : ""}`.replace(/[^\w-]/g, "_");
    const main = escape(color), second = escape(accent ?? color);
    const rules: string[] = [];

    const shows = (part: Part) => !part.on || (part.on === "filled") === filled;
    const lasts = (parts: Part[]): number => Math.max(0, ...parts.filter(shows).flatMap((part) => [part.move ? (part.move.delay ?? 0) + durationOf(part.move) : 0, lasts(part.parts ?? []), lasts(part.cut ?? [])]));
    // One clock for all parts, the pause included, so they stay together round after round.
    const total = lasts(icon.parts) + rest * rate;

    /** The attributes that play a move, or only its brush stroke, or all but that. */
    const moving = (move: Move | undefined, only?: "draw" | "rest") => {
        if (!move || !animated) return "";
        const delay = move.delay ?? 0, long = durationOf(move);
        const names = tracksOf(move).filter(({ frames }) => !only || (only === "draw") === "strokeDashoffset" in frames[0]).map(({ frames, offsets }) => {
            const name = `${id}-${rules.length}`;
            const stops = frames.map((frame, i) => {
                const at = round(((delay + offsets[i] * long) / total) * 100);
                const places = [...(i === 0 && at > 0 ? ["0%"] : []), `${at}%`, ...(i === frames.length - 1 && at < 100 ? ["100%"] : [])];
                return `${places.join(",")}{${Object.entries(frame).map(([key, value]) => `${css(key)}:${value}`).join(";")}}`;
            });
            rules.push(`@keyframes ${name}{${stops.join("")}}`);
            return name;
        });
        if (!names.length) return "";
        const [x, y] = move.origin ?? [box / 2, box / 2];
        const play = names.map((name) => `${name} ${round(total / rate)}ms ${escape(move.ease ?? ease)} infinite`).join(",");
        return ` style="transform-box:view-box;transform-origin:${x}px ${y}px;animation:${play}"`;
    };

    const draw = (parts: Part[], key: string, cutting: boolean): string => parts.map((part, i) => {
        if (!shows(part)) return "";
        const own = `${key}${i}`;
        const accented = part.paint === "accent" && !cutting;
        const ink = cutting ? "#000" : accented ? second : main;
        const tint = accented && accent === undefined ? TINT : 1;
        const shade = part.shade === undefined ? "" : ` opacity="${part.shade}"`;
        if (part.parts) {
            const inner = draw(part.parts, `${own}_`, cutting);
            if (!part.cut) return `<g${moving(part.move)}>${inner}</g>`;
            const mask = `${id}-m${own}`, from = -box / 2, side = box * 2;
            return `<g${moving(part.move)}><mask id="${mask}" maskUnits="userSpaceOnUse" x="${from}" y="${from}" width="${side}" height="${side}"><path fill="#fff" d="M${from} ${from}h${side}v${side}h${-side}z"/>${draw(part.cut, `${own}c`, true)}</mask><g mask="url(#${mask})">${inner}</g></g>`;
        }
        if (part.line) {
            const weight = part.weight === undefined ? "" : ` stroke-width="${round(width * part.weight)}"`;
            const dashes = inDashes && !cutting ? ` stroke-dasharray="${dashesOf(icon.style, width * (part.weight ?? 1))}"` : "";
            const length = part.move?.draw && animated ? ` pathLength="1"` : "";
            return `<path d="${part.line}" stroke="${ink}"${tint < 1 ? ` stroke-opacity="${tint}"` : ""}${weight}${dashes}${shade}${length}${moving(part.move)}/>`;
        }
        const fill = `fill="${ink}"${tint < 1 ? ` fill-opacity="${tint}"` : ""}${part.spine ? "" : ` fill-rule="evenodd"`}`;
        if (part.spine && part.move?.draw && animated) {
            const mask = `${id}-m${own}`;
            return `<g${moving(part.move, "rest")}><mask id="${mask}" maskUnits="userSpaceOnUse" x="${-box}" y="${-box}" width="${box * 3}" height="${box * 3}"><path d="${part.spine.d}" pathLength="1" stroke="#fff" stroke-width="${part.spine.width}" stroke-linecap="round" stroke-linejoin="round"${moving(part.move, "draw")}/></mask><path d="${part.fill}" ${fill} mask="url(#${mask})"/></g>`;
        }
        return `<path d="${part.fill}" ${fill}${shade}${moving(part.move)}/>`;
    }).join("");

    const body = draw(icon.parts, "", false);
    const style = rules.length ? `<style>${rules.join("")}@media (prefers-reduced-motion:reduce){[style*="${id}-"]{animation:none!important}}</style>` : "";
    const side = size === undefined ? "" : ` width="${size}" height="${size}"`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}"${side} fill="none" stroke-width="${width}" stroke-linecap="${cap}" stroke-linejoin="${join}"${crisp ? ` shape-rendering="crispEdges"` : ""}>${style}${body}</svg>`;
}

/** The icon as a PNG file on a clear ground, `size` px wide. Without a colour it is black. `near` says which document draws it, for one in a popout. */
export async function iconPng(icon: IconDrawing, { size = 512, color = "#000", ...options }: Omit<IconSvgOptions, "animated" | "speed" | "rest"> = {}, near?: Node | null): Promise<Blob> {
    const px = Math.min(4096, Math.max(1, Math.round(size)));
    const image = new (ownerWindow(near).Image)();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg(icon, { ...options, color, size: px }))}`;
    await image.decode();
    const canvas = ownerDocument(near).createElement("canvas");
    canvas.width = canvas.height = px;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0, px, px);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Export failed"))), "image/png"));
}
