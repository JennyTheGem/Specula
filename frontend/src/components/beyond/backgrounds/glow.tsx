"use client";

import { useMemo, useState, type ComponentProps, type Ref } from "react";
import { GRAIN, GRAIN_PASS, SOFT_SCENE, useShaderBackground, type Uniforms } from "./shader";
import { usePointerLens } from "./pointerLens";
import { backgroundClass, type Resolution } from "./canvasLoop";
import { useReduceMotion } from "../animate/useReduceMotion";
import { mergeRef } from "../utils";

export type GlowProps = {
    /** Any CSS colours, up to four, from the far edge of the light to its hottest part. Defaults to the theme's accent tokens. */
    colors?: string[];
    /** Brightness of the light. */
    intensity?: number;
    /** Film grain, 0 to 1. */
    grain?: number;
    /** How fast it drifts. At 0 the grain holds still too. */
    speed?: number;
    /** Frame cap. */
    fps?: number;
    /** Share of the full resolution, 0 to 1. Lower it to save battery. */
    resolution?: number;
    /** Holds the current frame. Reduce motion, a hidden tab and scrolling it out of view hold it too. */
    paused?: boolean;
    /** Where the drift starts, so every mount draws the same frame. Leave it out for a new start each mount. */
    seed?: number;
    /** Draws on one WebGL context for all backgrounds that set it, so any number can show at once. A browser keeps about 16 contexts. Read once at mount. */
    shared?: boolean;
    className?: string;
    ref?: Ref<HTMLCanvasElement>;
} & Omit<ComponentProps<"canvas">, "ref" | "children">;

// Calibration knobs.
const CONFIG = {
    // New grain patterns per second while it moves.
    grainRate: 24,
};

// The current grain pattern as a pixel offset, under 1000 so a mediump float holds it exactly.
const grainSeed = () => {
    const k = Math.floor((performance.now() / 1000) * CONFIG.grainRate);
    return [(k * 37) % 997, (k * 17) % 991];
};

// Shared by the glow backgrounds. A scene builds linear light over a clear
// ground and ends with glow(), which writes it as sRGB for GRAIN_PASS: grain at
// device pixels, then the light's brightest channel as coverage.
export const GLOW_PRELUDE = `
uniform float uIntensity;

// Drift per second at speed 1.
const float DRIFT = 0.5;
// How far the hottest colour lifts toward white, and how much the light dims
// toward the box edges.
const float CORE = 0.45;
const float VIGNETTE = 0.35;

float fbm(vec2 p, int octaves) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
        if (i >= octaves) break;
        s += a * noise(p);
        p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.02 + vec2(17.3, 9.1);
        a *= 0.5;
    }
    return s;
}

mat2 rot(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat2(c, -s, s, c);
}

// The palette's ends and middle: far falloff, body, hot core.
vec3 farColor() { return paletteAt(0.0); }
vec3 bodyColor() { return paletteAt(0.5); }
vec3 hotColor() { return mix(paletteAt(1.0), vec3(1.0), CORE); }

// Box height units, centred, y up.
vec2 boxUv() { return (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y; }

// Linear below 0.6, a soft shoulder above, so the core never clips hard.
vec3 shoulder(vec3 c) {
    vec3 k = 0.6 + 0.4 * (1.0 - exp(-(c - 0.6) / 0.4));
    return mix(c, k, step(0.6, c));
}

// The light as the sRGB the grain reads, gain times as bright.
vec3 glowLight(vec3 c, float gain) {
    vec2 e = gl_FragCoord.xy / uResolution - 0.5;
    c *= gain * (1.0 - VIGNETTE * smoothstep(0.35, 0.95, length(e * vec2(1.2, 1.0))));
    return pow(shoulder(max(c, 0.0)), vec3(1.0 / 2.2));
}

vec3 glowLight(vec3 c) { return glowLight(c, uIntensity); }

void glow(vec3 c) {
    gl_FragColor = vec4(glowLight(c), 1.0);
}
`;

// NaN or a negative falls back, so a bad prop never blanks the shader.
const positive = (n: number, fallback: number) => (Number.isFinite(n) ? Math.max(0, n) : fallback);

type GlowCanvasProps = GlowProps & {
    /** The scene: helpers above `main()`, which ends with `glow(c)`. */
    fragment: string;
    /** The component's own class. */
    name: string;
    /** The scene's own uniforms, read every frame. */
    uniforms?: () => Uniforms;
    /** The scene reads the pointer: `uPointer` and `uHover` from usePointerLens. */
    interactive?: boolean;
    /** Keeps the loop running at speed 0, while the scene is still moving on its own. */
    awake?: boolean;
    /** Seconds that lens takes to catch up with the pointer. */
    lensResponse?: number;
    /** Scene px per CSS px. Soft light renders small; a scene with hairlines or crisp edges passes SHARP_SCENE. Read once at mount. */
    scene?: Resolution;
    /** A device px pass in place of the plain grain, on GLOW_PRELUDE and GRAIN, reading the scene from `uScene`. It ends with `grain(glowLight(c))`. Read once at mount. */
    post?: string;
};

// A glow scene on a canvas filling its positioned parent, decorative and
// aria-hidden. Without WebGL it stays empty.
export function GlowCanvas({
    fragment,
    name,
    uniforms,
    interactive = false,
    awake = false,
    lensResponse,
    scene = SOFT_SCENE,
    post,
    shared,
    colors,
    intensity = 1,
    grain = 0.5,
    speed = 1,
    fps = 30,
    resolution = 1,
    paused = false,
    seed,
    className,
    ref,
    ...rest
}: GlowCanvasProps) {
    const reduceMotion = useReduceMotion();
    const still = paused || reduceMotion;
    const reacts = interactive && !still;
    const [random] = useState(() => Math.random() * 100);
    const start = seed !== undefined && Number.isFinite(seed) ? seed : random;
    const [lensBusy, setLensBusy] = useState(false);
    const canvasRef = useShaderBackground(GLOW_PRELUDE + fragment, {
        start,
        fps,
        // At speed 0 every frame is the same, so it draws once, then only while the lens moves or fades.
        paused,
        sleeping: speed === 0 && !awake && !(reacts && lensBusy),
        resolution: scene,
        share: resolution,
        shared,
        post: post ? GLOW_PRELUDE + GRAIN + post : GRAIN_PASS,
        colors,
        speed,
        uniforms: () => ({
            ...uniforms?.(),
            uIntensity: positive(intensity, 1),
            uGrain: positive(grain, 0.5),
            // A still frame keeps one grain pattern.
            uSeed: still || speed === 0 ? [0, 0] : grainSeed(),
            ...lens(),
        }),
    });
    const lens = usePointerLens(reacts, canvasRef, lensResponse, speed === 0 ? setLensBusy : undefined);
    const setCanvas = useMemo(() => mergeRef(canvasRef, ref), [canvasRef, ref]);

    return <canvas aria-hidden="true" {...rest} ref={setCanvas} className={backgroundClass(name, className)} />;
}
