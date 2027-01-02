# Every page

For any change below `frontend/src`. `src/` is `frontend/src/` here, with `screens/`, `components/` and `api/` in it. A `.ts` or `.tsx` name without a folder is somewhere below it.

## Building a page

- The UI is built with **BeyondUI**. Before writing any component, search its `registry.json` and use what is there (where it lives: `CLAUDE.local.md`).
- Components are **copied** into `frontend/src/components/beyond` with the CLI, never linked: no hardlinks, symlinks, path aliases or imports into the BeyondUI repo. Add one from `frontend/` with `beyondui add <name>`.
- Commit `frontend/.beyondui/base.json`, `update` merges from it. Style through the CSS variables in `src/app.css` before editing a copy.
- German and English from the start: every visible text goes through `t()`, with the key in both `src/i18n/en.json` and `de.json` (a test compares them).
- Pages get data only through `src/api`: `types.ts` is the contract, `sample.ts` the stand-in, `index.ts` picks one. `connect()` feeds `src/store.ts`, pages read from there.
- The app runs in `createBrowserRouter` because only that one has `useBlocker` for unsaved changes. The routes stay in `App.tsx`. A test that opens the server settings needs `createMemoryRouter`.
- Where a new page goes: something of one server to that server's links in the nav (Discord only with a bot, see [discord.md](discord.md)), accounts and people to the Account entry as a tab (`accountPages.ts`), how this browser looks to the settings. A new entry at the bottom of the nav only when it is none of these.
- Dashboard layout: widgets/panels are rearrangeable/addable, not a single fixed layout.

## Look

- Design: read `docs/design-system.md` before styling. Docked nav, one board per server in edge to edge columns of glass over one slow light, Outfit, tokens only. Dark is the default, light a choice in the settings, never the system's: a colour needs a value in `:root` and in `:root.light` of `src/app.css`. Nothing floats. People can change the accent, so never hardcode a green.
- Icons: only BeyondUI's animated plain pack, `<DrawnIcon icon={trash} />` from `components/beyond/icons`. `filled` for the current page, `dashed` for anything disabled or not there. If the pack lacks an icon, do not take one from elsewhere: ask the maintainer to add it to BeyondUI.
- What a server's tile and accent look like: [server-pages.md](server-pages.md).

## Every action answers at once

Nobody clicks and wonders (decided 2026-12-27). The dev tools have "slow answers" and "fail", try every new action with both.

- Small things that can be taken back and whose result is known show it at once and wait in the background: join requests, whitelist, unban, switches, saved commands. When it fails, the old state comes back in its place and a message says so. An answer that comes late or in another order never brings back an old state.
- What the server has to do first, or what is dangerous, shows that it runs: start, stop, backup, kick, ban, restore, removing a server, account or backup, everything with a password or token. Its button shows loading, cannot be pressed twice, and nothing says done before it is.
- Everything that loads has four looks: loading, empty, failed with a way to try again, and filled. Loading keeps the space, so nothing jumps.
- The keyboard focus stays where it was, also when a row leaves, and a screen reader hears the result. In a row that live data can take away at any moment, `KeepFocus` gives it to the title.
- How (`frontend/src/actions.ts`): `instant` for the first kind, `run` with `useRunning` for the second, never a `busy` of its own beside them (only the forms with a password and the pages before sign in keep theirs). `waiting.ts` lays what still waits over what the backend told, so `Server` in `store.ts` is always what the page shows and `useRealServer` what is true. The success message comes with the answer, an `instant` that failed offers to try again, and a newer message about the same thing replaces the old one.
- `useLive` loads and tries again, `Loading` and `Failed` are the looks. The first one shows after 150 ms.
- When live data is gone (`lost`), one line above every page says so and it connects again by itself. What is there stays until the new data is complete, so nothing typed and nothing that waits gets lost.
- What the backend does for it: [backend.md](backend.md).

## Dangerous actions

- Dangerous actions ask for the password again when it was typed more than 10 minutes ago, signing in counts. A new one: `needPassword()` last in `sample.ts`, "Asks" in `types.ts`, then run it through `attempt` with a `question`, or `askSure` first when it asks anyway (`src/sure.ts`). When what asked can be gone by the answer, `back` says who gets the focus. Giving, taking, giving up or handing over an owner role needs it every time: the password, and the code with two-factor on, go into the call itself (`send` of `askPassword`, for these `useOwnerQuestion`). A question about an account closes with `gone` once its answer could only fail.
- Which ones these are: [accounts.md](accounts.md), Sessions and security. What an action adds to the activity log stands there too.
