/** A dangerous action, and the password was typed too long ago: api.confirmPassword, then again. */
export class ConfirmError extends Error {
  readonly code = "confirm";
  constructor() {
    super("The password is needed again");
  }
}
