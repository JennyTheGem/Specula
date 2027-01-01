import type { FastifyInstance } from "fastify";
import type { TwoFactor, TwoFactorSecret } from "../../../shared/contract.ts";
import { LASTS } from "../http/cookies.ts";
import { Refusal } from "../http/errors.ts";
import type { Parts } from "../parts.ts";
import { askAgain } from "./gate.ts";
import { bodyOf, giveRenewed, questionOf, tryOnce, withPassword, type Typed } from "./signIn.ts";
import { appAddress, base32 } from "./totp.ts";
import { codesLeft, finishWaiting, isOn, makeRecoveryCodes, SETUP, startWaiting, turnOff } from "./twoFactor.ts";

/** Everyone turns two-factor on and off for themselves. */
export function ownTwoFactor(app: FastifyInstance, parts: Parts) {
  const { db, sessions, log, live } = parts;
  const ASKS = { config: { access: "account" as const, ownForm: true as const }, schema: questionOf("account", "password") };
  const needsOn = (account: string) => {
    if (!isOn(db, account)) throw new Refusal("unknown");
  };

  app.get("/api/session/two-factor", { config: { access: "account" } }, async ({ me }): Promise<TwoFactor> => {
    const { id } = me!.account;
    return { on: isOn(db, id), codesLeft: codesLeft(db, id) };
  });

  /** A new secret, also when it is on already. Until finish everything stays as it is. null: password or code is wrong. */
  app.post<{ Body: Typed }>("/api/session/two-factor", ASKS, async (request): Promise<TwoFactorSecret | null> => {
    let answer: TwoFactorSecret | null = null;
    await withPassword(parts, request, request.body, (_, { account, session }) => {
      const secret = startWaiting(parts, account.id, session.id);
      answer = { secret: base32(secret), address: appAddress(account.name, secret), expiresIn: SETUP };
    });
    return answer;
  });

  /** The first code of the new secret. Answers the recovery codes, this once. null: wrong code. */
  app.post<{ Body: { code: string } }>("/api/session/two-factor/finish", { config: { access: "account", ownForm: true }, schema: bodyOf("account", "code") }, async (request, reply): Promise<string[] | null> => {
    const { account, session } = request.me!;
    // Else someone with a copy of the session could try every code, and take the account with the recovery codes.
    const done = await tryOnce(parts, { codeOf: account.name, browser: `setup ${session.id}`, code: "app" }, async (ended) => {
      const finished = sessions.change(({ end, forget, renew }) => {
        const { account, session } = askAgain(parts, request);
        const again = isOn(db, account.id);
        const codes = finishWaiting(parts, account.id, session.id, request.body.code);
        if (codes === "over") throw new Refusal("expired");
        if (!codes) return null;
        // Whoever is in without a code is out, also with a copy of this browser's cookies.
        end({ account: account.id, except: session.id });
        forget(account.id);
        if (!again) live.send({ type: "accounts" });
        log.add(account, { kind: again ? "twoFactorAgain" : "twoFactorOn" });
        return { codes, token: renew(session.id), until: session.signedInAt + LASTS.session };
      });
      ended(finished ? "finished" : "wrong");
      return finished;
    });
    if (!done) return null;
    giveRenewed(parts, reply, done.token, done.until);
    return done.codes;
  });

  /** Answers the new confirmedFor, null when password or code is wrong. */
  app.post<{ Body: Typed }>("/api/session/two-factor/off", ASKS, async (request): Promise<number | null> => {
    needsOn(request.me!.account.id);
    return withPassword(parts, request, request.body, (_, { account }) => {
      if (!turnOff(db, account.id)) throw new Refusal("unknown");
      live.send({ type: "accounts" });
      log.add(account, { kind: "twoFactorOff" });
    });
  });

  /** Ten new recovery codes, the old ones end. null: password or code is wrong. */
  app.post<{ Body: Typed }>("/api/session/two-factor/codes", ASKS, async (request): Promise<string[] | null> => {
    needsOn(request.me!.account.id);
    let codes: string[] | null = null;
    await withPassword(parts, request, request.body, (_, { account }) => {
      needsOn(account.id);
      codes = makeRecoveryCodes(db, account.id);
      log.add(account, { kind: "recoveryCodesMade" });
    });
    return codes;
  });
}
