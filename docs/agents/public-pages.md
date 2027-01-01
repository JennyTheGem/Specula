# Public pages

What strangers see without a session. `src/` is `frontend/src/` here, with `screens/`, `components/` and `api/` in it. A `.ts` or `.tsx` name without a folder is somewhere below it. More on the sign-up page: [join.md](join.md), on the report page: [reports.md](reports.md), on the map: [server-pages.md](server-pages.md).

## All of them

- Public pages: `/status/:id` (`src/api/statusPage.ts`), `/map/:id` (`mapPage.ts`) and `/report/:id` (`reportPage.ts`) need no session, the whitelist page has its link and `/join/answer/:token` (`screens/JoinAnswer.tsx`) the token of one player. `/map/:id` also opens for everyone who can see the server, while it is private. A page that is off answers like an unknown server, a part that is switched off is not in the answer, and a crash is only offline. All four are sections of `ServerSettings` (`join`, `status`, `map`, `report`) with a `PageFold` each on the Pages tab, the first two share `LookFields` and `OwnTexts`. The preview of the whitelist page shows the way in that is on, Discord when both are. `api/samplePages.ts` holds what is saved for each server and its files: a new page goes in there, so `forget` clears it with its server. `useLive` keeps a page current, only the report form asks once, so nothing typed is lost.
- The backend's status and map answers carry `icon`, the address of the server's icon ([server-pages.md](server-pages.md)). Strangers get the picture through a page only while it is on. Through a private map only people who can see the server get it.
- Calls without a valid session have a limit, 300 a minute for each address (`createStrangers` in `backend/src/auth/limits.ts`, asked in the gate), then `wait` with the time. The files of the app and `/api/health` never count. A public route needs nothing for it. Every answer has `X-Robots-Tag: noindex`.

## Uptime on the status page

- Uptime on the status page (`src/uptime.ts` has the rules, `UptimeChart.tsx`): whole minutes online, offline and under maintenance per day. The backend adds these three, in seconds, to the hour rows of [players.md](players.md) and records nothing twice. Before it deletes an hour it adds it to one row per server and day (the date in the host's time zone), and deletes those after 90 days or with their server. What is missing was not measured, such as while Specula was off.
- Every stop counts as offline, a crash or not: if chosen stops were left out, strangers would know that the rest were crashes. Only maintenance does not count, whatever the server does meanwhile, because the page tells everyone about it anyway. So a planned stop that should not count goes under maintenance. Strangers get minutes per day, no times and no reasons. From the minutes anyone can still work out when a stop began that goes on or went over midnight.
- Settings saved before a part of the status page existed get its default (`readStatusPage`), the backend reads them the same way. The page ignores `look.form`.
