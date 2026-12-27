"use client";

import type { ReactNode } from "react";

import type { Status } from "../../state/status";
import DialogAlert, { type AlertAction, type DialogAlertProps } from "./DialogAlert";

export type ConfirmOptions = {
    /** The question. Names the dialog. */
    title: string;
    /** Read after the question. */
    description?: ReactNode;
    /** Name the action: Delete, Leave, Publish. */
    confirmLabel?: string;
    /** The way out. */
    cancelLabel?: string;
    /** Danger tone and a warning glyph, and focus starts on Cancel instead of the action. */
    destructive?: boolean;
    /** A promise keeps the dialog open and loading until it settles. A rejection keeps it open, showing the error. */
    onConfirm?: () => void | Promise<unknown>;
    /** Announced when an async confirm settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when an async confirm fails. Set to "" to stay silent. */
    errorLabel?: string;
};

export type DialogConfirmProps = Omit<ConfirmOptions, "onConfirm"> & {
    /** Shows it. */
    open: boolean;
    /** Close it from here. A promise keeps it open and loading until it settles, a rejection keeps it open with the error. */
    onConfirm: () => void | Promise<unknown>;
    /** Cancel, Escape or the backdrop. Ignored while a confirm is in flight. */
    onCancel: () => void;
    /** Externally driven status of the confirm button. An async onConfirm drives this on its own. Passing it leaves dismissal to you. */
    status?: Status;
} & Omit<DialogAlertProps<ConfirmAnswer>, keyof ConfirmOptions | "open" | "actions" | "dismiss" | "onAnswer" | "onCancel">;

export type ConfirmAnswer = "cancel" | "confirm";

/** A yes or no question as two answers: Cancel is the safe one, and takes focus when the action is destructive. */
export const confirmActions = (
    { confirmLabel = "Confirm", cancelLabel = "Cancel", destructive = false }: Pick<ConfirmOptions, "confirmLabel" | "cancelLabel" | "destructive">,
    status?: Status,
): AlertAction<ConfirmAnswer>[] => [
    { value: "cancel", label: cancelLabel, safe: true },
    { value: "confirm", label: confirmLabel, tone: destructive ? "danger" : "primary", autoFocus: !destructive, status },
];

// Controlled: close it from onConfirm and onCancel. For a one line
// `await confirm({...})` mount DialogHost once instead.
export default function DialogConfirm({ confirmLabel, cancelLabel, destructive, onConfirm, onCancel, status, ...rest }: DialogConfirmProps) {
    return (
        <DialogAlert
            {...rest}
            actions={confirmActions({ confirmLabel, cancelLabel, destructive }, status)}
            dismiss="cancel"
            onAnswer={(value) => (value === "confirm" ? onConfirm() : onCancel())}
        />
    );
}
