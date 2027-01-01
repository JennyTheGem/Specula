import type { Api, Typed } from "./types";

/** Only for tests: what answers a question for the password. */
export const typed = (password: string, code: string | null = null): Typed => ({ password, code });

/** Only for tests: the calls that name their account, as sent by whoever is signed in right now. */
export function own(api: Api) {
  const me = async () => {
    const session = await api.session();
    return session.status === "signedIn" ? session.account.id : "";
  };
  return {
    confirmPassword: async (password: string, code?: string) => api.confirmPassword(await me(), typed(password, code)),
    changePassword: async (current: string, next: string, code?: string) => api.changePassword(await me(), typed(current, code), next),
    giveUpOwner: async (password: string, code?: string) => api.giveUpOwner(await me(), typed(password, code)),
  };
}
