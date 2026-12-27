"use client";

import { createContext } from "react";

export type AvatarSize = "sm" | "md" | "lg" | "xl";
export type AvatarShape = "circle" | "rounded";

/** What an Avatar.Group hands its avatars, so each one need not repeat it. */
export const AvatarGroupContext = createContext<{ size: AvatarSize; shape: AvatarShape } | null>(null);
