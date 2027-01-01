import type { Api } from "./types";

/** Only for tests: the calls that name their account, as sent by whoever is signed in right now. */
export function own(api: Api) {
  const me = async () => {
    const session = await api.session();
    return session.status === "signedIn" ? session.account.id : "";
  };
  return {
    confirmPassword: async (password: string) => api.confirmPassword(await me(), password),
    changePassword: async (current: string, next: string) => api.changePassword(await me(), current, next),
    giveUpOwner: async (password: string) => api.giveUpOwner(await me(), password),
  };
}
