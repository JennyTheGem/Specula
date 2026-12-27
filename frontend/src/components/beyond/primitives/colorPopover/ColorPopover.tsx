"use client";

import { useId, useState, type CSSProperties } from "react";

import ColorPicker, { type ColorPickerProps } from "../colorPicker/ColorPicker";
import { FieldContext, useFieldControl } from "../field/fieldContext";
import Popover, { type PopoverTriggerProps } from "../popover/Popover";
import type { Align, Side } from "../../position/popoverPosition";
import { cx } from "../../utils";
import "./colorPopover.css";

type PickerProps = Pick<
    ColorPickerProps,
    | "value"
    | "onValueChange"
    | "onValueCommit"
    | "throttle"
    | "alpha"
    | "swatches"
    | "swatchesLabel"
    | "hueLabel"
    | "areaLabel"
    | "alphaLabel"
    | "hexLabel"
    | "eyedropperLabel"
    | "formatHue"
    | "formatArea"
    | "formatAlpha"
>;

export type ColorPopoverProps = PickerProps & {
    /** Controlled open state. Leave out to let the swatch drive it. */
    open?: boolean;
    /** Starts open, uncontrolled. */
    defaultOpen?: boolean;
    /** Called when the panel opens or closes. */
    onOpenChange?: (open: boolean) => void;
    /** The side the panel opens on. It flips when the other side has more room. On a phone it is a bottom sheet. */
    side?: Side;
    /** Where along the chosen side the panel lines up. */
    align?: Align;
    /** Names the swatch, read with the value after it, and the panel. Inside a Field, the Field's label does. */
    label?: string;
    /** The swatch is greyed and never opens. */
    disabled?: boolean;
    /** Opens to show the colour, but it cannot be changed. */
    readOnly?: boolean;
    /** Marks the value as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
} & Omit<PopoverTriggerProps, keyof PickerProps | "asChild" | "children" | "icon" | "label" | "tone" | "shape" | "status" | "disabled">;

/**
 * A swatch of the colour that opens a Color picker in a popover. The panel steps aside while the
 * eyedropper samples, so it never covers the colour being picked.
 */
export default function ColorPopover({
    value,
    onValueChange,
    onValueCommit,
    throttle,
    alpha,
    swatches,
    swatchesLabel,
    hueLabel,
    areaLabel,
    alphaLabel,
    hexLabel,
    eyedropperLabel,
    formatHue,
    formatArea,
    formatAlpha,
    open,
    defaultOpen,
    onOpenChange,
    side = "bottom",
    align = "start",
    label = "Color",
    disabled = false,
    readOnly = false,
    invalid = false,
    id,
    className,
    style,
    ...rest
}: ColorPopoverProps) {
    const field = useFieldControl({ id, invalid, "aria-describedby": rest["aria-describedby"] });
    const valueId = useId();
    const [sampling, setSampling] = useState(false);

    return (
        <Popover open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange} side={side} align={align}>
            <Popover.Trigger
                {...rest}
                id={field.id}
                tone="field"
                shape="square"
                label={`${label}, ${value}`}
                aria-labelledby={field.labelId ? `${field.labelId} ${valueId}` : undefined}
                aria-describedby={field.describedBy}
                disabled={disabled}
                icon={<span className="beyColorPopover__swatch" aria-hidden="true" />}
                className={cx("beyColorPopover", field.invalid && "beyColorPopover--invalid", readOnly && "beyColorPopover--readonly", className)}
                style={{ ...style, "--bey-cpop-fill": value } as CSSProperties}
            />
            {field.labelId && <span id={valueId} hidden>{value}</span>}
            <Popover.Content
                label={label}
                aria-labelledby={field.labelId}
                className={cx("beyColorPopover__panel", sampling && "beyColorPopover__panel--sampling")}
            >
                {/* The Field's id and error belong to the swatch, not the hex field inside. */}
                <FieldContext.Provider value={null}>
                    <ColorPicker
                        value={value}
                        onValueChange={onValueChange}
                        onValueCommit={onValueCommit}
                        throttle={throttle}
                        alpha={alpha}
                        swatches={swatches}
                        swatchesLabel={swatchesLabel}
                        hueLabel={hueLabel}
                        areaLabel={areaLabel}
                        alphaLabel={alphaLabel}
                        hexLabel={hexLabel}
                        eyedropperLabel={eyedropperLabel}
                        formatHue={formatHue}
                        formatArea={formatArea}
                        formatAlpha={formatAlpha}
                        label={label}
                        aria-labelledby={field.labelId}
                        disabled={disabled}
                        readOnly={readOnly}
                        invalid={field.invalid}
                        onPickingChange={setSampling}
                    />
                </FieldContext.Provider>
            </Popover.Content>
        </Popover>
    );
}
