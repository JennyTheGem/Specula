/** A dangerous action, and the password was typed too long ago: api.confirmPassword, then again. */
export class ConfirmError extends Error {
  readonly code = "confirm";
  constructor() {
    super("The password is needed again");
  }
}

/** A hand over to someone whose password was last set by someone else, see Account.ownPassword. */
export class NotOwnPasswordError extends Error {
  readonly code = "notOwnPassword";
  constructor() {
    super("Someone else set this account's password");
  }
}

/** Someone else knows the password of the signed-in account, see Account.ownPassword: nothing works before the person chose their own. */
export class MustChangePasswordError extends Error {
  readonly code = "mustChangePassword";
  constructor() {
    super("The password has to be changed first");
  }
}

/** The new password is the old one. */
export class SamePasswordError extends Error {
  readonly code = "same";
  constructor() {
    super("This is the current password");
  }
}
