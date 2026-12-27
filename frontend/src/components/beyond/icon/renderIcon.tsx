import type { ReactNode } from "react";

import Icon from "./Icon";

/** An icon prop: a name resolved through the registry, or any node as is. */
export const renderIcon = (icon: ReactNode) => (typeof icon === "string" ? <Icon name={icon} /> : icon);
