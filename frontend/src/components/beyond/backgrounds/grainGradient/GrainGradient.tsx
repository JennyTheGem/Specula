"use client";

import { GlowCanvas, type GlowProps } from "../glow";
import { PACK } from "../shader";

export type GrainGradientEdge = "top" | "bottom" | "left" | "right";

export type GrainGradientProps = Omit<GlowProps, "intensity"> & {
    /** The edge the light comes in from. */
    edge?: GrainGradientEdge;
    /** How far into the box the light reaches, 0 to 1. */
    reach?: number;
    /** Size of the colour masses: 2 doubles them. */
    scale?: number;
    /** Flat colour bands along the ramp, 0 for a smooth gradient. */
    bands?: number;
    /** The masses turn and part around the pointer and the light leans toward it. */
    interactive?: boolean;
    /** How far the pointer reaches, CSS px. */
    radius?: number;
    /** How strongly the pointer turns and parts the masses and leans the light: 0 for none, 2 doubles it. */
    strength?: number;
    /** Seconds the lens takes to catch up with the pointer. */
    response?: number;
};

// Direction from each edge into the box.
const EDGES: Record<GrainGradientEdge, [number, number]> = {
    top: [0, -1],
    bottom: [0, 1],
    left: [1, 0],
    right: [-1, 0],
};

// Calibration knobs.
const CONFIG = {
    // Strongest pointer, so the push stays under the lens and never folds.
    maxStrength: 3,
};

// The colour at a point of the ramp, as sRGB, shared by both passes.
const TINT = PACK + `
// How far the hottest part lifts toward white, and how far a colour gets past
// its stop before the soft shoulder.
const float WHITEN = 0.25;
const float GAIN = 1.5;

vec3 tint(float ramp, float strength) {
    vec3 col = paletteAt(ramp);
    col = mix(col, vec3(1.0), WHITEN * smoothstep(0.7, 1.0, strength));
    col = 1.0 - exp(-col * (0.6 + 0.7 * strength) * GAIN);
    return pow(col, vec3(1.0 / 2.2));
}
`;

// Two warped noise layers drifting different ways make soft colour masses. The
// light enters from one edge, its hue follows its strength along the palette,
// and coverage fades out so the page shows through as the ground. Grain goes
// over colour and coverage alike, so the falloff dissolves like print.
const FRAGMENT = TINT + `
uniform vec2 uEdge;
uniform float uReach;
uniform float uScale;
uniform float uBands;
uniform vec2 uPointer;
uniform float uHover;
uniform float uRadius;
uniform float uStrength;

// Drift in noise cells per second, how far the first layer bends the rest.
const float FLOW = 0.035;
const float WARP = 1.1;
// How ragged the light's front is, and its falloff curve.
const float FRONT = 0.16;
const float FALLOFF = 1.6;
// The pointer at strength 1: how far it turns the masses (radians) and pushes
// them aside (a share of its reach, times the strength under 1 or it folds),
// and how far the light leans toward it.
const float SWIRL = 0.5;
const float PUSH = 0.31;
const float LEAN = 0.06;
const float LEAN_WIDTH = 0.45;

float fbm(vec2 p) {
    return noise(p) + 0.5 * noise(p * 2.03 + 17.1);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
    float cells = 1.6 / max(uScale, 0.05);
    vec2 q = (uv - 0.5) * aspect * cells;
    // The masses turn and part around the pointer; nothing is drawn for it.
    vec2 puv = uPointer / uResolution;
    vec2 pq = (puv - 0.5) * aspect * cells;
    vec2 off = (uv - puv) * aspect;
    // Divided before squaring, so a tiny reach never underflows mediump.
    vec2 lo = off / max(uRadius * uPixel / uResolution.y, 0.001);
    float lens = uHover * uStrength * exp(-dot(lo, lo));
    float turn = SWIRL * lens;
    q = pq + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * (q - pq);
    // Sampling nearer the pointer moves the masses away from it. Zero at the
    // pointer itself, so the parting has no seam.
    q -= off * (cells * PUSH * lens);
    float t = uTime * FLOW;
    vec2 w = vec2(fbm(q + vec2(t, -t * 0.6)), fbm(q + vec2(5.2, 1.3) - vec2(t * 0.7, t * 0.4)));
    vec2 r = q + WARP * w;
    float a = noise(vec3(r * 0.9, uTime * 0.05));
    float b = noise(r * 1.7 + vec2(-t * 1.3, t * 0.5) + 9.0);
    float field = clamp(0.5 + 0.9 * a + 0.45 * b, 0.0, 1.0);

    // 0 at the light's edge, 1 where it no longer reaches. The front leans a
    // little toward the pointer along its whole width.
    float side = dot(off, vec2(-uEdge.y, uEdge.x)) / LEAN_WIDTH;
    float lean = LEAN * uHover * uStrength * exp(-side * side);
    float d = (dot(uv - 0.5, uEdge) + 0.5 + FRONT * b - lean) / max(uReach, 0.01);
    float light = pow(1.0 - clamp(d, 0.0, 1.0), FALLOFF);
    float strength = clamp(light * (0.55 + 0.6 * field), 0.0, 1.0);

    float ramp = clamp(strength * 0.8 + (field - 0.5) * 0.4, 0.0, 1.0);

    // Colour as sRGB and the strength as alpha, for PRINT_PASS. Bands have crisp
    // edges, so with them it writes the ramp itself, packed, and the post colours it at device px.
    if (uBands > 0.5) gl_FragColor = vec4(pack16(ramp), 0.0, strength);
    else gl_FragColor = vec4(tint(ramp, strength), strength);
}`;

// The post pass: bands, then grain at device pixels over colour and coverage alike.
const PRINT_PASS = TINT + `
uniform sampler2D uScene;
uniform float uBands;

// The grain at grain 1.
const float PRINT = 0.1;

void main() {
    vec4 scene = texture2D(uScene, gl_FragCoord.xy / uResolution);
    float strength = scene.a;
    vec3 col = scene.rgb;
    // uBands equal bands, the first and last colour at the ends.
    if (uBands > 0.5) {
        float x = unpack16(scene.rg) * uBands - 0.5;
        float soft = max(fwidth(x), 0.001);
        float k = clamp(floor(x) + smoothstep(0.5 - soft, 0.5 + soft, fract(x)), 0.0, uBands - 1.0);
        col = tint(k / max(uBands - 1.0, 1.0), strength);
    }
    float n = (hash12(gl_FragCoord.xy + uSeed) - 0.5) * PRINT * uGrain;
    float alpha = clamp(strength + n * 2.0 * smoothstep(0.0, 0.3, strength), 0.0, 1.0);
    if (alpha <= 0.0) discard;
    // pow(1 + n) once in sRGB is the linear (1 + n) the grain means.
    gl_FragColor = finishSrgb(min(col * pow(max(1.0 + n, 0.0), 1.0 / 2.2), 1.0), alpha);
}`;

// Soft drifting masses of colour with film grain, lit from one edge and fading
// into the page. The masses turn and part around the pointer and the light
// leans toward it. A canvas filling its positioned parent, decorative and
// aria-hidden. Without WebGL it stays empty.
export default function GrainGradient({
    edge = "bottom",
    reach = 0.6,
    scale = 1,
    bands = 0,
    interactive = true,
    radius = 190,
    strength = 1,
    response = 0.4,
    ...rest
}: GrainGradientProps) {
    return (
        <GlowCanvas
            {...rest}
            interactive={interactive}
            lensResponse={response}
            fragment={FRAGMENT}
            post={PRINT_PASS}
            name="beyGrainGradient"
            uniforms={() => ({
                uEdge: EDGES[edge] ?? EDGES.bottom,
                uReach: reach,
                uScale: scale,
                uBands: Math.max(0, Math.round(bands)),
                uRadius: Math.max(0, radius),
                uStrength: Math.min(CONFIG.maxStrength, Math.max(0, strength)),
            })}
        />
    );
}
