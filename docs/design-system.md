# Design system

Specula is one screen per server, split into columns that run edge to edge. Hairlines part them. The columns are glass over a slow light, dark by default or light. Nothing floats: no outer frame, no gaps between panels, no cards. Before you style anything, find the pattern below and copy it.

Where it lives:
- `frontend/src/components/beyond/`: BeyondUI, copied in. Its `index.css` holds the spacing, radius, motion and z-index tokens.
- `frontend/src/app.css`: Specula's colours, the type scale and the layout.
- `frontend/src/components/Pane.tsx`: the building block of every board.
- `frontend/src/components/Backdrop.tsx`: the light. `frontend/src/look.ts`: what a person changed in the settings.
- `frontend/src/theme.ts`: puts dark or light on `<html>`. `frontend/public/theme.js` does it before the first paint.
- `frontend/src/designSystem.test.ts`: fails on a raw font size, weight, tracking or line height.

## Rules

1. Tokens only. Never a raw size, colour, spacing or radius. If no token fits, the design is off, not the scale.
2. BeyondUI components first. Missing one, or an icon: ask the maintainer to add it there.
3. Same job, same look. Copy the nearest pattern before you invent one.
4. BeyondUI's CSS loads after `app.css`, so an override starts with `:root` or has one class more.
5. Every string in English and German. Nothing overflows from 320px up.

## Colour

| Token | Used for |
| --- | --- |
| `--color-background` | the ground: near-black and neutral, or a near white mist |
| `--pane` | what the glass is made of: the ground in the dark, a step lighter in light mode |
| `--color-foreground` | names, titles, controls |
| `--color-fg-secondary` | notes, counts, times. Never opacity for text |
| `--surface-border` | every hairline |
| `--fill-subtle`, `--fill-subtle-hover` | hover, then pressed and current |
| `--color-accent-solid` | what runs: power, meters, focus |
| `--color-accent-strong` | the main action, under white text |
| `--color-danger` | a crash, an error, something that deletes |
| `--color-warning` | a warning, in the log and in alerts |

Green is the logo's and the default. People can pick another accent, so never write a green: use the tokens. The accent marks what is live or what to press, never decoration.

A server can have an accent of its own (`Server.accent`, `#rrggbb` or null). On its pages it replaces the personal one, the light and the browser's bar included, mixed in `accent.ts`. The chart colours stay personal, they tint the tiles without a colour, so draw charts on a server's page with `--accent-mark`. There is no colour fade on a switch, the old colour would flash.

## Dark and light

Dark is the default. Light is a choice in the settings, per browser, and the system's preference is never read. Light mode is the class `light` on `<html>`: `:root` in `app.css` has the dark values, `:root.light` Specula's own light ones. BeyondUI's `.light` is there too, but every token it sets is set again, a test checks it.

| Token | Dark | Light |
| --- | --- | --- |
| `--color-background` | `#110f13` | `#e5f0eb` |
| `--pane` | the ground | `#f4f9f7` |
| `--color-foreground` | `#ecebef` | `#13261e` |
| `--color-accent-solid` | `#1f9d65` | `#046c46` |
| `--accent-depth` | 78%, the rest is black | 100%, it is deep enough |
| `--clear`, `--clear-deep` | 26%, 14% | 44%, 26% |
| `--color-danger` | `#ff9b91`, light enough for text | brick |
| `--color-warning`, `--color-caution` | BeyondUI's | ochre, olive ochre |

So that a colour works in both:

- Write a token. A new colour gets a value in `:root` and one in `:root.light`, never a rule per mode in a component.
- Mix toward `--color-foreground` or `--pane`, they turn with the mode. `--color-pure-black` and `--color-pure-white` do not: only under or on a fill of the accent.
- Lay a tint over `--pane`. Over the green light red and pink turn grey.
- A colour from `accent.ts` has a value for each mode: `drawnAccent` for CSS, `solidOf` with the mode for a plain hex.
- `--light-1` to `--light-4` are for the canvas, which tones them down. A picture of the light uses `--light-near` and `--light-far`.
- The edge of a field or a switch has 3:1 in both modes (`--color-border-subtle`), so do a switch that is on, a picked radio and the bars of a chart (`--accent-mark`). In light mode a field is lighter than its pane too. A line that only parts things is `--surface-border`.

## Glass and light

- One light for the whole app, `Backdrop.tsx`, coming from below. Its colours `--light-1` to `--light-4` follow the accent at a fixed lightness. Never add a second canvas.
- `--glass` is the sheet everything lies on, once per page: on the shell or the gate, not again on a pane. `--glass-deep` goes on top for small, dense text such as the log.
- No blur on the glass of the app: the light is soft already, and a blur over a moving canvas costs a lot. Forms before the app, menus, dialogs and popovers are frosted: `--color-ui` with `--panel-filter`. Text on them has to read over a white and a black picture too.
- Text over the glass keeps 4.5:1 even where the light is at its hottest. In the dark that is the brightest it gets, measured with `--light-4` over the whole window, in light mode the darkest. Raise the glass before you change the light.
- The settings can turn the light off or make the glass solid, and reduced transparency does it too. Every page has to work without the light.

## Type

Outfit, self-hosted. The log and the command line use `--font-mono`.

| Role | Size | Weight | Tracking | Used for |
| --- | --- | --- | --- | --- |
| Display | `--type-display` | `--weight-title` | `--tracking-display` | sign in and setup titles |
| Title | `--type-title` | `--weight-title` | `--tracking-title` | a page's heading, the server's name |
| Bar title | `--type-bar-title` | `--weight-heading` | `--tracking-bar-title` | names in the server list, dialogs, the brand, the two parts of the Discord page |
| Section | `--type-body` | `--weight-heading` | 0 | pane titles, names in rows |
| Body | `--type-body` | `--weight-body` | 0 | text and controls |
| Meta | `--type-meta` | `--weight-body` | 0 | notes, counts, times (`.meta`) |

Line height: `--leading-tight` for titles, `--leading-snug` for rows and notes, `--leading-body` for the rest. Numbers that change or line up are `tabular-nums`.

## Spacing and shape

- Padding `--padding-2xs` to `--padding-xl`, gaps `--gap-2xs` to `--gap-xl`. A pane's text starts at `--padding-lg`.
- Radius only on controls and small bits: `--radius-sm` for buttons, inputs and rows. Panes, the nav and the bar have none.
- Scrollbars are BeyondUI's, or the browser's own in the same look where a part scrolls by itself (log, nav, dialogs, the page). They never grow.
- No shadows, except what BeyondUI puts under menus, dialogs and toasts.

## Icons

Only BeyondUI's plain pack: `<DrawnIcon icon={trash} />`.

| Look | When |
| --- | --- |
| line | the default, it plays when its control is hovered or focused |
| `filled` | the current page in the nav |
| `dashed` | its control is disabled, or the thing is not there. It holds still |

An icon-only button is `shape="square"` with a `label`, which is also its tooltip.

## Text selection

The interface cannot be selected. What someone may want to copy can: the log, player names, addresses, versions, commands, error messages and everything typed. A new value like that gets the `selectable` class.

## Patterns

**Shell.** The nav is docked and starts open, below 1024px as an icon rail, on a phone it is a drawer. Whoever folds it finds it folded next time. How many columns a dashboard gets depends on the room beside the nav (`data-roomy`, set in `Shell.tsx`), never on the window. Under All servers it lists them, from six on it folds to five. The bar on top picks the server and holds what belongs to the whole app.

**Where a new page belongs.** Something of one server goes to that server's links in the nav, such as Discord once there is a bot. Accounts and people go to Account, as a tab. How this browser looks goes to Settings. The bottom of the nav gets a new entry only for what is none of these: it stays Account, Settings and Sign out.

**Board** (`.board`). Columns of panes. The dashboard: controls and players, requests and whitelist, backups over open reports, console over map. `board--even` for equal lists, as many as there are (the players page has reports over banned, for admins operators under playing now), with `board--map` the dashboard for moderators and helpers: controls and players, requests, open reports and whitelist, map. `board--one` for one thing that fills the window: the console, or the map with `fullMap`. On a very low window the console page scrolls, so that the log keeps its search and a few lines.

**World map** (`ServerMap.tsx`). The map from the nav and the top bar to the edges, without a head of its own: the nav says where you are, the heading is there for screen readers. Without a map one plain line stands in the middle.

**Pane.** Title, a quiet note (a count or a state), at most one action, a list that scrolls, a foot for a form. A list of players has a search beside its title, by Minecraft and Discord name: only the icon at rest, focus grows it into the field, text in it keeps it open. An empty list says so in one plain line. A note from a player stays on one line in its row, a click opens all of it in a popover. A request says first where it came from: the @name, or "From a link", then nobody has proven who it is. A report from the report page calls the name of its writer unverified, without an @, a face or a link.

**Row** (`ListRow`, `.playerRow`). Avatar, name, a Meta line, its actions at the end. The actions always show.

A player's name is a link to their page and reaches over the whole row, only a note and the actions stay their own.

**Player page** (`Player.tsx`). Two columns with hairlines, on a phone one: who it is with the actions as buttons, then the numbers as rows of name and value. The page scrolls, not its panes. Playtime per day is BeyondUI's bar chart with one line of scale, a day without play has no bar and its date is crossed out, a sentence under it says the same. Forgetting the player stands last, apart from the other actions, with a line beside it that says what it does or why it cannot be done now.

**Maintenance.** A mode beside the server's state, never in its place: the word follows the player count or the state in lists (", maintenance"), the dashboard and the status page have one line with the wrench that says who can still join. The dialog names everyone who gets in without being picked, a group that is off says so with a link to its setting. No warning colour, someone wanted it. The switch asks only on the way in, off is one click with an undo.

**Hours of a week** (`PlayHoursPane.tsx`). BeyondUI's heatmap, a day per row, on a phone an hour per row so that it never scrolls sideways. A sentence above it says the answer. One hue in steps from 3:1 up (`--hours-few` to `--hours-many`), any accent gets the same lightness. What was not measured is hatched and never looks like zero, which is a dot.

**Face** (`PlayerFace`). A player's row shows the face of their skin, with hard pixels, or one of nine drawn ones when there is none. Accounts keep their letters. A server shows its Minecraft icon wherever it is listed (`ServerTile`), on a ground without colour and with a hairline inside its edge, so a see-through, a very dark and a very light one keep the shape of the tile. Without one, or when it does not load, it has its letters, on its accent if it has one.

**List page** (`.serverList`). Servers and accounts: a page head with one action, then rows from edge to edge, a hairline under each. The main owner's account stands first, for everyone else without actions, then the other owners, with actions only for the main owner. The crown of an admin opens a menu: the owner role first, handing over the main owner role last, in red behind a line. Whoever cannot get a role yet has the entries disabled and dashed, with the reason in them and as a line in the row.

**Log of days** (`Activity.tsx`). One line per entry in fixed columns: time, who, a sentence, the server, on a phone in two lines. A heading and a hairline per day, no dots or icons per kind. Links are underlined, what is gone is text. Filters stand above it and in the address, where a server and a person are their ids. A removed one stays in the list and says so under its name. New entries come in on top and leave the rows in sight where they are.

**Countdown.** What would throw players out (restart, stop, backup) opens `WhenDialog`: right away or a wait, the chat preview under it. A running countdown is one line with an icon in the controls pane, `CountdownNote`, and takes the player count's place in the server list. A crashed server that starts again by itself has the same line (`CrashNote`, both are a `TimerNote`), with the button that keeps it off. One that stays down has an alert in its place.

**Saved commands** (`SavedCommands.tsx`). Small secondary buttons in their own row above the command line, wrapping, scrolling inside past three rows, with one ghost button at the end that opens the list to add, edit and remove. With none saved there is no row, only a ghost plus beside Send.

**Mods** (`screens/Mods.tsx`). Two columns, on a phone one: adding, then the list. What a mod is and the backup stand above the drop zone, below it what was left out with a reason each, then the files on their way in BeyondUI's upload list. The files of a server are rows: the name as it is on disk, breaking where it has to, its size under it, then the switch and the bin. No icon and no guess at what it is. A file of Specula has no controls and says where it is from. While the server runs one line above the page says why everything is disabled, with Stop at its end.

**Planned job** (`ScheduleSection.tsx`). A row that reads as a sentence, with its switch, edit and remove. Edit and Add open the fields in a popover at their button (`JobPopover.tsx`), a sheet on a phone. An edit shows in the row at once, as long as it makes a whole job, a new job joins the list with Add. Why a run was skipped is a quiet line with a warning sign.

**Right-click menu** (`ContextMenu`). On every row that has actions, with the same menu wherever the same thing is listed. A server has `ServerMenu`, in the list and in the nav. It only repeats and adds shortcuts: whatever matters also has a visible button. The log keeps the browser's own menu.

**Gate** (`Gate.tsx`). Sign in, setup and the whitelist link: a glass panel docked to the side, the light has the rest. On a phone it is the whole page. The setup starts with a small page of its own for its code (`SetupCode.tsx`), the wide wizard follows. Whoever has a password from someone else gets a page of its own after the sign in (`OwnPassword.tsx`): why, the form of the account page, one `solid` button, and below it who is signed in with a quiet way out.

**Code of a sign in** (`CodeStep.tsx`). With two-factor on a second step takes the place of the sign in form, in the same panel: title, one sentence that names the account, the six cells, `solid`. The last digit sends it. Below it two quiet ways, one under the other: a recovery code in a plain field, where a paste with letters lands too, and back to the password. What went wrong stands under the field. Once the time is over the password is back, with the name and one line that says why.

**Public page** (`PublicPage.tsx`, `publicPage.css`). A page anyone with the link can open, in a Gate, with the server's accent. One that is off and one that never was are both `NoPage`. The public map page is one bar with the map filling the rest, a server with an icon of its own shows it there in the place of the logo. A server's own background replaces the light, under a darker panel. The whitelist form stands at the side or as a box in the middle, as tall as what is in it. On a phone the background shows as a strip above. It sizes by its own width, so `preview` draws the same page inside settings, where nothing can be pressed. Video is muted and loops, and everything that moves holds still under reduced motion.

**Status page** (`StatusView.tsx`, `statusView.css`, `PublicPage` with `full`). As wide as the window, no gap above. It leads with the name, the state and who is on, the way in stands beside it, then the uptime, the map with the rest of the height, and the players in a column of their own that scrolls. Before the name stands the server's own icon, with the dot of its tile while it is online and not in maintenance. Without one an icon for the state stands there. Each part is its own sheet of glass, never one on another: where they end, the light or the server's background has the rest. On a phone one column in the order a player needs. A change of state keeps every part in its place, an answer that fails says so in a bar over the foot.

**Uptime** (`UptimeChart.tsx`). BeyondUI's bar chart with one full bar per day, 30 instead of 90 where it is narrow. The sentence above it is the answer. Online is `--accent-mark`, offline red (with a red accent online turns green), maintenance is striped, a day that was not measured is only a mark on the ground line. A short stop is drawn taller than it was so that it shows, the words have the real number.

**Form.** Fields under each other, two short ones side by side with `.pair`. A hint under the field, the error takes its place.

**Account** (`components/AccountArea.tsx`). One title, Your account, Accounts and Activity as tabs. The tab names the page, so a page starts with a quiet line and its action (`.tabHead`), without a heading of its own. Someone who may only see their own account gets no tabs.

**Own account** (`screens/Account.tsx`). Settings rows for name, role and password, for admins of all servers also the Minecraft name, which turns into its field to edit, for another owner their role with Give up, then a row per session: browser and system as its name, when it was last used, when and from where it signed in. This device comes first. Ending one needs no question, only a toast. All the others at once asks. A session that was ended elsewhere is a plain line on the sign in page, never an error.

**Discord page** (`screens/Discord.tsx`). Two parts with a larger heading each and a line from edge to edge between them: what the bot does for this server, then the one bot for all servers. Without a token the bot comes first, and one quiet line in the server settings leads the main owner here in place of the nav entry. Only the main owner has the buttons for the token, everyone else one plain line that says so. The bot has settings rows, then a row per Discord server with links to its Minecraft servers. Only the first part waits for the Save bar. For an admin of only some servers the second part is one row with the bot's state, and the Discord server is a name with Disconnect at the end of its row. What they cannot do is one plain line that says who can, without a link. A secret that is saved never shows again, only since when it is there. Replace turns its row into the field, with Save and Cancel, and gives the focus back.

**Settings row.** `Field` with `layout="inline"`: label and hint, then the control, a hairline between rows. Only the control reacts to a click, never its name or the space beside it (in all forms).

**Tabs of a page** (`SettingsTabs.tsx`). For a page too long to scroll through, or pages that share one entry in the nav: links with an address each, a line under the open one, scrolling sideways on a phone. A dot marks a tab with unsaved changes, a warning sign one with a mistake.

**Invite links** (`InviteLinks.tsx`). A ghost icon beside the search of who wants to join opens one dialog: the open links as rows, a name or a sentence and one line each, then the form, already filled in for the usual case. The list scrolls by itself, so the form stays in sight. A new link takes the place of both, with the address, Copy and Done, and only Done leaves it, to the list with the new link in it. The button's label and the title of the list say how many are open. What is shown once never goes into a toast.

**Answer page** (`AnswerView.tsx`). Where someone from an invite link waits, in the look of the whitelist page: the server's tile and name, the answer as the title, the player with their face, then what to do now. Only a yes has the address, with its copy button. A change swaps the words in place and is said to a screen reader, the focus stays.

**Folds** (`PageFold.tsx`). For long parts of one tab that are rarely needed together, such as the public pages: BeyondUI's accordion from edge to edge, several can be open. The folded row says the name, one quiet line about its state, and carries the tab's marks. Saving with a mistake unfolds its part.

**Save bar** (`SaveBar.tsx`). For a page that is saved as a whole, such as the server settings or a server's part of the Discord page. It sticks to the foot and is only there while something is changed: a quiet line, Discard, Save. Its buttons end where the fields end, on the Pages tab at the right edge like its previews, on a phone they share the width. Leaving with changes asks first (its own tabs do not count), or waits for a save that is under way. Signing out and a server that is gone do not ask. What only applies after a restart is said by `RestartNotice`, on the page and on the dashboard.

**Buttons.** `solid` once per screen, for the one thing a gate page is for. `primary` for the answer that is waited for, `secondary` for a pane's action, `ghost` for icons in rows and heads. A button stands where its group ends: beside the title, at the right edge of its row or pane, or directly below the text or field it belongs to, at the same left edge. Never after a text of limited width: in a wide pane it floats in the middle there. That goes for the buttons of a pane, bar, row or form. An empty state keeps icon, title, sentence and button together in the middle. Something that deletes or throws people out asks first and names what happens.

**Type and version** (`useVersionPick`). The versions follow the type. A type without the picked version gets the next older one, and the hint under the fields says so in the same line, so nothing moves. Going back to the first type brings the first version back. What the world is too new for stays in the list, disabled, with its reason. When a save also needs the password, both are one question.

**Password again** (`PasswordDialog`). A dangerous action's own question carries the password field when it is needed, never a second dialog after it. The field has focus, a mistake shows under it. Whoever has two-factor on finds a field for the code below it, and the mistake never says which of the two it was. Two questions that could be mixed up look different: only the one with more at stake is red, and it offers the other one (`.instead`).

**Disabled.** A control that comes back stays in place, disabled with a dashed icon. It does not vanish.

**Backing up.** Comes from `Server.backingUp`, so it survives a reload. The backups pane shows `BackingUp` (spinner and line) above its list, its button is disabled with the reason as tooltip, `StateText` adds it after the state. The power switch spins until the copy is done, Start and Remove are disabled.

**Restoring a backup.** Runs in the same line and with the same parts held (`isHeld`), from `Server.restoring`. A button that is off in every row for one reason has that reason once, as a line above the list, and each button points to it with `aria-describedby`. `RestoreEnd` in the shell tells the end on every page to whoever saw it run, the line in the pane (`Server.restored`) to everyone who comes later.

**Roles.** What someone's role does not allow is not shown at all: no button, no menu entry, no pane, no link. Dashed stays for what is not possible right now. Ask `useCan`, and check that the board still fills its width without the part.

**Feedback.** What can be taken back shows at once, the toast comes with the answer. When it fails the row is back in its place and the toast has Try again. Everything else shows that it runs on the button that was pressed, on every row that has it. A row without that button gets the spinner over its face, after 150 ms. The power switch moves once the server really changed. A question closes and its button shows what runs, a form stays open with a loading button, so nothing typed is lost. The second click of a double click does nothing where something leaves or changes at once under the pointer: the lists and the buttons on a player's page. A mistake in a field says so under it.

**Loading** (`Loading.tsx`). Skeletons in the page's own classes and sizes, with the titles that are known already, so nothing jumps. Where not even the frame of the page is known, a spinner in the middle. **Failed** (`Failed.tsx`) is one line and Try again, in the place of the content. Live data that is gone is the same line above the page, which stays as it was.

**Motion.** BeyondUI's springs and icon animations only. No entrance effects. All of it respects reduced motion.

## Widths

| Width | Layout |
| --- | --- |
| 71.5rem and more beside the nav (`data-roomy`) | the board fills the window, only panes scroll |
| less | two columns, the page scrolls |
| window below 45rem | one column: controls, console, then the lists |

## Before you finish

- `npx vitest run frontend/src/designSystem.test.ts` passes.
- Your page next to the dashboard: same titles, same rows, same hairlines.
- As a phone with touch: 320px and 390px wide, and held sideways, in German: nothing overflows, controls are 44px, typed text is 16px or more (else the phone zooms in), and nothing sits under the notch or the home bar (`--safe-*`).
- With the largest text size: nothing overflows.
- With a yellow and a blue accent: still readable.
- All of it in dark and in light mode.
- With the keyboard only: focus is visible and never lost.
