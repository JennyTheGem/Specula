/** The id of a step's title, so a panel can be named by it. `base` is the Stepper's id. */
export const stepTitleId = (base: string, index: number) => `${base}-step-${index}`;

export const stepPosition = (step: number, total: number) => `Step ${step} of ${total}`;
