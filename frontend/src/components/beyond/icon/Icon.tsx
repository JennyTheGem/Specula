"use client";

import type { CSSProperties, HTMLAttributes, Ref } from "react";
import { resolveIconSrc } from "./iconRegistry";

export type IconProps = {
    /** An `iconify:` name, or a `beyond:` one from an icon pack. */
    name: string;
    /** Paints the glyph in this CSS colour. */
    color?: string;
    /** Width and height: a number is px, a string any CSS length such as `"1.25em"`. */
    size?: number | string;
    /** What a screen reader reads. Empty is decorative. */
    alt?: string;
    ref?: Ref<HTMLElement>;
} & Omit<HTMLAttributes<HTMLElement>, "color" | "children">;

// Central icon primitive. Renders a registered glyph as an <img> tinted by the
// theme-aware .icon-img (--icon-brightness). Nothing here ever reaches a CDN.
//
// A `color` is painted through the glyph as a mask instead, because the bundled
// SVG is white and an <img> cannot be recolored. Same file, no second request.
export default function Icon({ name, color, size, className = "", alt = "", style, ref, ...rest }: IconProps) {
    const src = resolveIconSrc(name);
    const sized = size === undefined ? style : { width: size, height: size, ...style };
    if (color) {
        return (
            <span
                ref={ref}
                className={`icon-mask ${className}`}
                style={{ "--icon-mask": `url("${src}")`, backgroundColor: color, ...sized } as CSSProperties}
                role={alt ? "img" : undefined}
                aria-label={alt || undefined}
                aria-hidden={alt ? undefined : true}
                {...rest}
            />
        );
    }
    return (
        <img
            ref={ref as Ref<HTMLImageElement>}
            src={src}
            className={`icon-img ${className}`}
            alt={alt}
            style={sized}
            draggable={false}
            {...rest}
        />
    );
}
