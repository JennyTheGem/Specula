import { matchPath } from "react-router";

/** The tabs of the Account area, one entry in the nav. The first is for everyone, the others are for admins. */
export const ACCOUNT_PAGES = [
  { path: "/account", label: "account.title" },
  { path: "/accounts", label: "accounts.title" },
  { path: "/activity", label: "activity.title" },
] as const;

export const accountPageAt = (pathname: string) => ACCOUNT_PAGES.find(({ path }) => matchPath(path, pathname));
