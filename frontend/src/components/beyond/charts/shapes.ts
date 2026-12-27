/** A picture for a CSS mask, so a placeholder takes the shape of a chart. Its lengths can be percentages of the box. */
export const maskOf = (body: string, attributes = "") =>
    `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${body}</svg>`)}")`;

/** For a body drawn in a box of 100 by 100 that stretches with the placeholder. */
export const STRETCHED = 'viewBox="0 0 100 100" preserveAspectRatio="none"';

const HEIGHTS = [46, 64, 55, 78, 62, 88, 70, 52];

/** How far entry `i` of a placeholder reaches, 0 to 100: uneven like data, and always the same. */
export const reachOf = (i: number) => HEIGHTS[i % HEIGHTS.length];
