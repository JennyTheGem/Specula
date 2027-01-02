# Backend

For any change below `backend/src`. A `.ts` name is somewhere below it, `http/` is in it. Sign in, passwords and roles: [accounts.md](accounts.md). The bot's door: [bot.md](bot.md). Docker, disk and backups: [servers.md](servers.md). How long personal data stays: [players.md](players.md).

## Calls and answers

- `app.ts` has the order: `shield` (headers, Host, Origin, proxy) before `gate`, so nothing from elsewhere reaches a session. The shield adds no route, the gate would not see it.
- Every call that changes something sends `x-specula: 1` and only JSON. `request.address` is where it comes from, never `request.ip`, `request.host` or a forwarded header.
- A new route says who may call it: `config: { access }`, the values are `RouteAccess` in `backend/src/auth/gate.ts`. Without it the start stops. A route of one server has `:server` in its address and `{ right }` as access. It also gets its line in `LINES` of `gate.test.ts`, and a body gets a schema with `additionalProperties: false`.
- `request.me` is who asked when the call came, good for reading only. A change runs in `sessions.change`, calls `askAgain(parts, request)` first and reads its target there too, after everything slow. A dangerous one passes `{ confirmed: true }`, one that needs the password every time goes through `withPassword` (`signIn.ts`). To refuse, throw a `Refusal`: it undoes the change.
- Which actions are dangerous: [accounts.md](accounts.md), Sessions and security. What a new entry in the activity log needs and may hold: there, Activity log.
- Every answer is `no-store` unless its route sets another `cache-control`.
- The built app runs under the Content-Security-Policy in `http/shield.ts`: no inline script or style in `index.html`, no other hosts. What it blocks shows only behind `http/pages.ts`, never on the dev server. A page that is not ours, such as the map, gets `FRAMED_CSP`.
- Every page sends a strict Content-Security-Policy. Every change has a CSRF check, the event stream checks the origin. Uploads and the map can never run code as Specula.

## Sessions and live data

- A session ends only through `end` in `sessions.change`, so that `onEnd` closes what it has open. The log entry goes into the same change (`parts.log.add`). It keeps only what `FIELDS` in `backend/src/activity.ts` names for its kind.
- The live data is one stream for each tab, GET `/api/events` (`live.ts`). Who may hear an event is read when it is sent, never kept. A change tells the pages with `live.send` (everyone who may hear it) or `live.tell` (one account) inside `sessions.change`: it goes out once that is written. The log, ended sessions and the Discord bot tell by themselves. What a server is comes only from `serverOf` in `servers.ts`, only what it uses right now (`memory.used`, `cpu`) is 0 there and added by `usage.fill` on its way into the stream.
- The backend sends the event of a change right before or after its answer, handles two calls about the same thing in their order, and every call of the page ends after a time without an answer. What takes minutes (start, stop, restart, backup, restore) answers at once, and its end comes with the live data, also when it failed.

## Settings of a server

- They lie in one table, a row of JSON for each section (`settings.ts`), and are loaded and saved in `serverSettings.ts`. Memory and CPU lie in `servers`. A new section is one entry in `SECTIONS`: its defaults, its check and its tab. The keys of the defaults are all the fields there are. Raise `bodyLimit` when a section is larger.
- A check gets only the changes and what was saved before, since what was not sent can count differently, such as bans after another Discord server.
- A row that is read goes through the check too, with the same value twice: a part that fails gets its default, and what the check returns counts. So a check never relies on something a restart can take away.
- Who may change only some of it is asked right after `askAgain` in the PATCH, with `maySave`, `mayTie` and `mayBanThere` from `shared`. One field that is not theirs refuses the whole save.

## Secrets and other hosts

- What is stored encrypted goes through `parts.secrets` into the table `secrets` and nowhere else.
- Secrets at rest: the encryption key is generated at install into a permission-restricted `.env` (gitignored), not typed by the admin. Each server's RCON password is new at every start and goes only into its `server.properties`. RCON passwords and the Discord bot token (entered in the wizard) are stored encrypted in SQLite with the key from `.env`, so a DB leak alone doesn't expose them.
- A call to another host goes only through `parts.outside` (`outside.ts`), a new host gets its line in `HOSTS` there. Mojang is asked only through `parts.mojang`, which has the limit of 30 lookups a minute for the whole install. What was read before a lookup is read again after it.

## Tests

- Tests get a filled app and a browser with cookies from `testAccounts.ts`.
