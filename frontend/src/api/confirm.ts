/** A dangerous action, and the password was typed too long ago: api.confirmPassword, then again. */
export class ConfirmError extends Error {
  readonly code = "confirm";
  constructor() {
    super("The password is needed again");
  }
}

/** The new password is the old one. */
export class SamePasswordError extends Error {
  readonly code = "same";
  constructor() {
    super("This is the current password");
  }
}
