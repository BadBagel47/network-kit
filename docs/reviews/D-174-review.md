# D-174: design review ("top tier")

Date: 2026-12-09. Scope: the branch `develop` at 0.23.0 (20c0f84), not yet published. Read only: no code was changed, nothing was deployed, Cloudflare was not touched.

The earlier reviews (D-093, D-122) looked at security, quota and correctness. This one looks at design: what the owner and the players meet, and what the games' developers (the owner's agents) meet.

## How it was done

- Read: the shared rules (v1.14) and WEB.md, `AGENTS.md`, `docs/HANDOFF.md`, `docs/BACKLOG.md`, `docs/ADMIN.md`, `docs/INTEGRATION.md`, and the code of the admin page (`admin/public`), Playtest-rutan (`src/client/playtest.js`), Playtest Remote (`admin/public/remote`), the notices (`src/client/notices.js`), the recording mark (`src/client/room.js`) and the demo (`examples/demo/public`).
- Screenshots in Chromium of local builds, in `docs/reviews/D-174-shots/`:
  - The admin page with made-up figures, mocked the same way as `tests/browser/admin.mjs` (four games, links, reports, an Open test), at 390×844 (phone), 820×1180 (iPad) and 1280×800 (computer); plus empty and failing states.
  - Playtest-rutan, Playtest Remote, the sign-in, the demo, a notice and the recording mark against the real admin and demo Workers in `wrangler dev`.
- Measured in the page: tap target sizes, how far the tab row overflows, where the save message is when the page is scrolled, focus styles, contrast.
- The developer side (API and guide) was read in a separate pass; I checked its main claims against the code myself (marked "checked" below).

**Not verified:** nothing was tried on a real phone or iPad, in Safari/WebKit, or with a screen reader. Sizes and contrast are measured in Chromium. Decisions recorded in `docs/HANDOFF.md` are respected: for example the name *Cloudflare limiting*, notices in English, and the control-room style are not questioned here.

## Summary

The product is in good shape underneath: the control-room style on the admin page is clear and has character, states are shown with a word and not only a colour, the emergency stop is well protected, reduced motion is respected, Playtest Remote has large buttons throughout, and the scripted test's strip keeps the game in view. The gap to "top tier" is not in single screens but in four places:

1. **Testing is the owner's main task, and it is the hardest to reach.** Tester links are the third of five panels in one tab; reports are in another tab that is off the screen on a phone; nothing says a new report has come in.
2. **When something goes wrong, the page mostly says nothing**, or says it where it cannot be seen (a failed save, including an emergency stop, shows a line at the top of the page while the owner is scrolled down).
3. **Three surfaces, three design languages** (admin, Playtest, demo): different colours, pressed states, corner radii and button heights. Each is fine alone; together they do not read as one product.
4. **A new game starts from a 12,600-word guide with no quick start**, and a misspelt option is accepted without a word.

Findings 1–5 are what I would do first. Everything that changes the look or the behaviour is marked **Owner's decision**.

## Findings, ranked by impact for the owner

Sizes: small (under an hour or two of work), medium (a run of its own), large (several runs).

### 1. Playtest is spread over two tabs, and the common tasks are the furthest away

- **Saw:** tester links and Open test are panels three and four of five in *Länkar och meddelanden*; on a phone that tab is 4,076 px tall (almost five screens), and the tester-link form starts about two screens down (`admin-phone-lankar.png`). Reports and recordings are in *Rapporter*, the fifth tab. Making a link and then reading what came back means two tabs and a long scroll each time.
- **Why it matters:** the owner tests alone on a phone, an iPad and a computer; making a tester link and reading a report are the most frequent things done on this page, more frequent than game links, lobbies or messages.
- **Proposal:** one tab **Test** holding, in this order: Rapporter (newest first), Testarlänkar, Öppet test, Inspelningar. *Länkar och meddelanden* keeps Spellänkar, Lobbyer and Meddelande, and can then be called just *Länkar*, which also shortens the tab row (finding 3).
- **Size:** small to medium (moving existing panels; no new server work). **Owner's decision** (changes where things are).

### 2. Failures are silent, or shown where they cannot be seen

- **Saw:**
  - A save that fails writes *"Sparades inte (500)."* in a line under the tab row. Scrolled down to the third game card, that line is 412 px above the screen (measured; `admin-error-save-scrolled.png` shows the page with no sign of the failure). This includes *NÖDSTOPP* and *Häv stoppet*.
  - The same holds for success: *"Sparat. Spelen ser ändringen inom 30 sekunder."* is only seen when the page is at the top.
  - Messages carry raw status numbers: *"Sparades inte (500)"*, *"Länken skapades inte (403)"*, *"Öppet test slogs inte på (429)"* (`admin/public/app.js:187`, `:822`, `:1187`).
  - Every list load ends in `.catch(() => {})` (`app.js:125-132`): without a connection, or when the sign-in has run out in an open tab, lists simply stay as they were. A lost connection during a form submit throws inside the handler and shows nothing at all.
  - When Cloudflare's figures cannot be read, the grey placeholders on every card stay for ever, as if still loading (`admin-error-usage-spel.png`).
  - Buttons are not disabled while a request runs, so a double tap makes two links.
- **Why it matters:** the page saves at once and without a Save button, so the only proof that a change happened is this feedback. On a phone the owner is almost always scrolled down.
- **Proposal:** one fixed message area at the bottom of the screen (above the home bar), used for every save and every failure, in plain words with what to do: *"Sparades inte. Ingen kontakt med servern – försök igen."*, *"Du är utloggad. Logga in igen."* (on 401, show the sign-in). Failed loads say so in the list with *Försök igen*. Placeholders are replaced by *"Siffrorna saknas just nu"* when the figures fail. Buttons are disabled while their request runs. An emergency stop that could not be saved gets a red, staying message.
- **Size:** medium. No decision needed for showing errors; the look of the message area is a small **owner's decision**.

### 3. On a phone, half the tabs are hidden and the page forgets where you were

- **Saw:** the tab row is 708 px wide in a 360 px space; *Spel*, *Länkar och meddelanden* and half of *Förbrukning* show, while *Inställningar*, *Rapporter* and *Logg* are off screen. The scrollbar is hidden (`scrollbar-width: none`) and nothing hints that the row scrolls (`admin-phone-spel.png`). The chosen tab is not kept: a reload, or coming back to the page, always opens *Spel*, and no address leads straight to a tab. *Logga ut*, used perhaps once a month, has a row of its own at the top of every screen on the phone.
- **Why it matters:** one-hand use on a phone; the owner cannot keep a home-screen shortcut to the reports, and each visit starts with a sideways swipe to find them.
- **Proposal:** (a) keep the tab in the address (`#rapporter`), so reload, back and bookmarks work; (b) on narrow screens, a fixed bar at the bottom with short names and small drawn icons (Spel · Test · Länkar · Förbrukning · Mer), where *Mer* holds Inställningar, Logg and Logga ut; on wide screens the row stays as it is; (c) at least a faded edge on the row if (b) is not wanted.
- **Size:** (a) small, (b) medium. **Owner's decision** for (b).

### 4. Reports: nothing says what is new, and a report is hard to scan

- **Saw:** the list is the same every visit: no mark for reports not yet opened, no count on the tab, no way to show only *Fungerade inte*. The tab loads only when it is tapped, so an open page never shows a report that arrived meanwhile. An opened report is six or seven lines of grey text of the same size (`admin-phone-rapporter.png`): the script's line, the measurements, the device, the address and the page's errors run together, and the most useful part (what failed) is in the middle. Pictures open in a new browser tab.
- **Why it matters:** reading reports is the whole point of Playtest for the owner; today it means opening each one to see whether it has been seen before.
- **Proposal:** a dot on reports not opened in this browser and a count on the tab (*Test 3*); filter chips (Alla · Fungerade inte · Delvis · Fungerade); in an opened report: failed checks and the page's errors first, the tester's answers next, then device and address under a small heading *Enhet*; pictures open in the page's own dialog (the QR dialog already exists); the list refreshes with the rest of the page each minute while the tab is shown.
- **Size:** medium. **Owner's decision** (new behaviour: read marks, filters).

### 5. A tester link takes more steps than needed, and can only be seen once

- **Saw:** the form asks for the game as free text, who it is for, how long, and the game's address (`admin-phone-tester-made.png`). After *Skapa testarlänk* a QR dialog opens (good when the link is for another device); for the device in hand the steps are close the dialog, *Kopiera*, new browser tab, paste. There is no *Öppna*. The link is "shown only now": to use the same tester name on a second device the owner makes a second link, while a lobby's links can be copied again at any time. The agent can already make links through its workflow, and the game's page is remembered per game, but only after the first link.
- **Why it matters:** the owner tests on three devices, so this is done several times per test round.
- **Proposal:** after a link is made, three equal buttons: **Öppna här**, **Dela** (the phone's own share sheet, `navigator.share`, hidden where it is missing) and **QR-kod**; the dialog does not open by itself on a phone. The game is chosen from a list (connected games and games that have had a tester link) with *Annat…* for a new name. A link can be shown again from its row for as long as it is valid, as lobbies already do; if the kit keeps only a fingerprint of the token (I did not check how it is stored), offer *Ny länk med samma namn* instead.
- **Size:** small to medium. **Owner's decision** (showing a link again is a security trade-off: anyone signed in to the admin page could copy it).

### 6. A new game has no quick start; the guide is reference, history and operations in one

- **Saw (checked):** `docs/INTEGRATION.md` is 557 lines and about 12,600 words. Before any room exists, a new game reads about vendoring, version policy, the stability table, GameApi compatibility and state migrations (lines 12–59). There is no minimal complete game: the only whole example is the demo's 630-line `examples/demo/public/app.js`, which mixes three games, diagnostics, Playtest and lobbies. The text carries its own history: 83 backlog IDs, about 60 "from 0.x" marks and 16 owner question numbers; 16 lines are longer than 600 characters, and the `limits` cell of the options table is a 1,000-character paragraph. `templates/` holds only the update workflow. Getting a game going is about nine steps over six files, and three things must be asked or guessed (the address, that the game's name must equal the Worker's name, when `workers_dev: false` applies).
- **Why it matters:** every game is built by an agent that reads this guide in each session; the owner pays for that reading in time and quota, and every misreading becomes a bug in a game. Buzzy, Bricks and Boomers are still to move.
- **Proposal:** split the guide into four files: **Quick start** (about 60 lines: a complete host-run game to copy, and the server-run variant), **Reference** (options, events, methods, errors as short tables), **Recipes** (reload, takeover, lockstep, Playtest wiring) and **Operations** (deploy, addresses, the admin page, the report workflows). Move IDs and question numbers to the changelog and keep one short "since" mark. Add `examples/minimal-host/` and `examples/minimal-server/`, run by the tests, and `templates/game/` (options file, worker, wrangler config, deploy workflow, one page) with a one-page checklist.
- **Size:** medium to large. Documentation and examples only; no decision needed beyond priority.

### 7. A misspelt or invalid option is accepted without a word

- **Saw (checked):** `createRoomServer` passes every key it does not know on to the room (`src/server/worker.js:75-80`), where it is merged over the defaults (`src/server/room-core.js:145`); only `mode`, `rules`, the roles, `ownerRole` and `codeLength` are checked. So `takover: true` or `gracems` does nothing, and a misspelt value of `access`, `pauseBy` or `ownerLeave` silently behaves as one of the valid ones. The client's constructor ignores unknown keys the same way, and the smoke test has no such check.
- **Why it matters:** the result is a game that works, but with the wrong takeover, pause or privacy behaviour, found weeks later in a play test with friends.
- **Proposal:** the smoke test and the server report unknown keys and bad values, naming the nearest valid one (*"unknown option takover; did you mean takeover?"*): as a warning in the next version and as an error in the MINOR after it; the client warns once in the console.
- **Size:** small to medium. **Owner's decision** (a game with a misspelt option would stop starting once it is an error).

### 8. Three surfaces, three design languages

- **Saw:**

  | | Admin page | Playtest-rutan and Remote | Demo |
  | --- | --- | --- | --- |
  | Background / panel | `#0a0e13` / `#111821` | `#0b0e20` / `#10142a` | `#0d1117` / `#161b22` |
  | Accent | `#4cc2ff` | `#7db4ff` | `#1f6feb` |
  | A chosen button | dark fill, blue outline | yellow fill | blue fill |
  | Corners | 20 / 16 / 14 / 12 / 10 px | 14 / 12 / 10 / 8 px | 6 px |
  | Button height | 44 px (40, 36, 32 in places) | 40 and 32 (panel), 48 (Remote) | 34 px |
  | Good / bad | `#3ddc84` / `#ff4d4f` | `#7fd49a` / `#ff7b72` | `#3fb950` / `#ff7b72` |

  Inside the admin page, the report badges and checks use colours of their own outside the page's variables (`admin/public/style.css:232-239`), although the file's first line says all colours come from them. The result badge in *Rapporter* is green/yellow/red, while the same three results in Playtest-rutan are all yellow when chosen. Compare `admin-phone-rapporter.png`, `remote-phone-test.png` and `demo-phone-game.png`.
- **Why it matters:** Playtest Remote is opened from the admin page's address and looks like another product; a friend who meets the panel, a notice and the recording mark in one game sees three styles.
- **Proposal:** one small set of shared values (background, panel, line, text, muted, accent, good, warning, bad; three corner sizes; one control height of 44 px), written once and used by all three style sheets and the two built-in ones in the client. Keep the control-room style as the base, since the owner chose it; Playtest keeps its yellow "chosen" only if the owner wants the panel to stand out from the game on purpose.
- **Size:** medium. **Owner's decision** (changes the look of Playtest and the demo).

### 9. Playtest-rutan on a phone: the send buttons are below the fold, and the box covers the game

- **Saw:** at 390×844 the open box is 364×587 px, about 70 % of the screen (`panel-phone-test.png`). In a test with two questions, the result buttons, the picture buttons and *Skicka* are below the box's own fold (content 675 px in a 539 px area), so every report needs a scroll inside a small box. First placement is "left, a third down", which on a phone is on top of the middle of the game. The folded flask (`panel-phone-folded.png`) and the script strip (`panel-phone-strip.png`) work well.
- **Why it matters:** this is the screen the owner uses most while testing on the phone.
- **Proposal:** on narrow screens the open box is a sheet fixed to the bottom, full width, at most half the height, with a fixed footer holding the three result buttons and *Skicka*; steps and questions scroll above it. Dragging stays on wide screens. Place the box using the visible viewport (`visualViewport`), so a page wider than the phone cannot push it out of reach (seen with the test page's 640 px canvas in phone emulation).
- **Size:** medium. **Owner's decision.**

### 10. Playtest-rutan has no visible keyboard focus and no pressed state

- **Saw:** the panel's style has no `:focus-visible` and no `:active` rule (`src/client/playtest.js:143-202`). A focused button gets the browser's default ring, measured as 1 px in near-black on the panel's dark blue: in practice invisible (`panel-desktop-focus.png`). A tap gives no visual answer, since the tap highlight is switched off. The web basics the owner approved (WEB.md point 1; adaptation 1.1) were applied to the admin page, Playtest Remote and the demo, but the panel and the notice box, which live inside the games, were not in that list.
- **Why it matters:** on the computer the owner tabs through the panel; on the phone a tap that shows nothing gets tapped twice.
- **Proposal:** add the same three rules to the panel's and the notice box's built-in styles: a 2 px ring in the accent colour for the keyboard, the fields' own ring, and a pressed state.
- **Size:** small. Covered in spirit by the owner's approval of the web basics; confirm with the owner that it extends to the panel.

### 11. Many tap targets are under 44 px

- **Saw (measured):** Playtest-rutan: every button 40 px, *Fjärr* and the fold button 32 px (the fold button 30 px wide), the strip's *Ja*, *Nej* and *Stoppa* 32 px. Admin page: list buttons 40 px, *Sedan: …* 36 px, the QR button on a card 36 px, the fold headings 32 px, the × that removes a mode 31×32 px. The recording mark is 54×22 px. The demo's buttons are 34 px. Playtest Remote has none under 44 px.
- **Why it matters:** the strip's *Ja*/*Nej* are answered while looking at the game, often with a thumb; the fold button is the most used control in the panel.
- **Proposal:** 44 px as the least height everywhere (the shared values in finding 8); the strip may keep a low look but gets 44 px of touch area; the recording mark keeps its size but gets an invisible 44 px touch area, since it must stay small (F-154).
- **Size:** small.

### 12. Open test's three addresses are unreadable

- **Saw:** each address is printed whole in a narrow column beside two buttons, breaking into five or six lines of monospace, on the computer as well as the phone (`admin-desktop-lankar.png`, bottom left; `admin-phone-lankar.png`).
- **Why it matters:** the owner never reads these addresses; they are copied or scanned. They take most of the panel and push *Slå av* and the day's use out of view.
- **Proposal:** one row per kind: a plain name (*Spela in*, *Rapportera*, *Båda*), *Kopiera*, *QR-kod* and *Dela*; the address itself on one cut-off line or behind *Visa adressen*.
- **Size:** small.

### 13. Wording: internal terms and long explanations

- **Saw (examples):** *CLOUDFLARE_ANALYTICS_TOKEN* in a message to the owner; *"… Worker (statiska filer räknas inte). Över gränsen svarar Workern med fel 1027"*; *GB-s*; *dpr 2*; *"Enheter: phone 6, tablet 3, desktop 2"* (English inside Swedish); *"Ett spel är Workerns namn"*; *"Sparades inte (500)"*. The note above the meters is five lines on a phone and explains the 20:1 counting rule before any figure (`admin-phone-forbrukning.png`). Each panel in *Länkar och meddelanden* opens with three or four lines of explanation that the owner has read many times. The page's heading and browser title are *network-kit* on every screen, the sign-in included.
- **Why it matters:** the owner does not read code; these words are noise at best. The shared rules ask for plain words.
- **Proposal:** one pass over all texts: a first line of at most one sentence per panel, the rest behind a small *Mer* (the fold already exists); device kinds in Swedish (*mobil, surfplatta, dator*); technical names only under *Om siffrorna*; the browser title names the tab (*Rapporter – network-kit*).
- **Size:** small. **Owner's decision** on the wording (a list of before/after texts for the owner to approve).

### 14. Empty and first-time states, and two small faults found on the way

- **Saw:**
  - A page with no games says *"0 av 0 spel öppna"* and *"Inga kopplade spel än. Ett spel syns här när det har frågat adminsidan."*, with no next step (`admin-real-empty-phone.png`).
  - The preview of a message to players has no icon until the owner types or changes the kind (`admin-desktop-lankar.png`: the blue box); `preview()` is not called when the page loads.
  - The game field for tester links and Open test has a `pattern` the browser rejects (`[a-z0-9][a-z0-9-]{0,62}`: an unescaped `-` last in a class is invalid in the mode browsers now use). Chromium logs an error and skips the check, so a name with capitals or spaces is sent and refused by the server with a status number (`admin/public/index.html:105`, `:128`).
  - *Kopiera* answers *Kopierad* even where the browser has no clipboard (`navigator.clipboard?.writeText`, `app.js:80`, `:830`, `:847`).
- **Proposal:** the empty page says what to do (*"Koppla ett spel: se guiden, avsnitt 2"* for the agent, and for the owner *"Be spelets agent koppla spelet"*); call `preview()` at load; write the pattern as `[a-z0-9][a-z0-9\-]{0,62}`; show *"Kunde inte kopiera – markera texten"* when copying fails.
- **Size:** small. No decision needed (faults).

### 15. Accessibility: several small gaps

- **Saw:**
  - Playtest-rutan's texts are Swedish inside pages whose language is English (`<html lang="en">`); the panel sets no `lang`, so a screen reader reads Swedish with English pronunciation. The same holds for the English notices on a Swedish game page.
  - Old (revoked, expired) rows are dimmed with `opacity: 0.6`, which brings their small grey text down to a contrast of about 3.7:1 against the panel (4.5:1 is the usual floor); the same dimming is used for reported tests in the panel and Remote.
  - Fold markers and the meter's open/close mark are text characters (▸ ▾ ▲ ▼), drawn differently per device; WEB.md asks for drawn arrows in dropdowns for the same reason.
  - The 30-day chart tells games apart by colour only (eight colours), with a table as the other way in (good).
  - A notice has `role="alert"` (good) but its *OK* does not get focus, so a keyboard user must tab through the game to reach it.
- **Good already:** labels on every field, `aria-pressed`/`aria-current` on choices, status words beside the lamps, `prefers-reduced-motion` respected, charts with a table view, the QR dialog is a real `<dialog>`.
- **Proposal:** `lang="sv"` on the panel's root and `lang="en"` on the notice box; dim old rows by colour (a muted text colour that still reaches 4.5:1) rather than opacity; one drawn chevron for all folds; focus moves to *OK* when a notice appears only if the game has not asked to keep the keyboard (the panel already has that rule).
- **Size:** small.

### 16. Confirmations: the browser's own boxes, and uneven rules

- **Saw:** the admin page uses the browser's `confirm()` and `alert()` for revoking, removing and the "50 kept" message, next to its own styled QR dialog. On an iPad the browser's box shows the page's address and a different look. The rules differ: revoking a link asks, removing a message to players does not; removing a report asks, lifting an emergency stop does not (lifting reopens the game for everyone).
- **Proposal:** one confirm dialog of the page's own (the QR dialog's frame), with the action's name on the button (*Återkalla*, not *OK*); ask for everything that cannot be undone (revoke, delete, remove all, *Häv stoppet*), and nothing else; where possible offer *Ångra* for a few seconds in the message area of finding 2 in place of a question.
- **Size:** small to medium. **Owner's decision** (whether *Häv stoppet* should ask).

### 17. The guide disagrees with itself and the code in places

- **Saw (checked):**
  - The contents line lists nine sections and ends with "9 Privacy"; the file has twelve, 9 is *Security model*, 10 is *Privacy*, and *Playtest* (11) and *Continuing after a reload* (12) are missing from it (`docs/INTEGRATION.md:10`).
  - The `limits` row says rooms are limited to "40 a day per visitor" in one place, while section 11 and the code say 6 an hour and 20 a day (lines 158 and 496).
  - Line 266 says a server that cannot be reached gives `reason` `'timeout'`; `create` and `joinLobby` give `'network'` (`src/client/room.js:229`, `:286`), `'timeout'` comes only from the connect timer (`:359`), and giving up gives `'unreachable'` (`:482`).
  - `README.md:12` still says *"Coming: one admin page for all games"*, which has existed since 0.7.
- **Proposal:** correct these four, and add a small test: the contents line matches the headings, and every option in the code's defaults appears in the options tables.
- **Size:** small. Documentation only.

### 18. Errors come in three shapes

- **Saw (from the separate pass; the client lines checked):** a refused `create`/`join` is a `RoomError` with a numeric `code` and a text `reason`; the `closed` event is `{ code: number, reason, text }`; the `error` event is `{ code: 'place-taken', command }`, where `code` is a word; HTTP refusals are `{ error }`. `NetworkRoom.info` lets a raw network error through while `create` wraps it. The guide's list of command errors ends in "…", and its close-code table gives numbers but not the exported names (`CLOSE.FULL` …), so games write `4005` by hand.
- **Why it matters:** each game writes its own mapping from these to what the player sees, and each agent gets it slightly wrong in a different way.
- **Proposal:** one table in the reference with every reason, close code (with its `CLOSE.*` name) and command error; one stable word (for example `kind`: `'full'`, `'rate-limited'`, `'unreachable'`) present on all three; `info` rejects with a `RoomError`. All added beside what exists, so no game breaks.
- **Size:** medium. **Owner's decision** (an addition to the API).

### 19. No editor help, and the copy in each game carries no guide

- **Saw (from the separate pass):** there are no type files and little JSDoc (`createRoomServer(gameOptions = {})` is untyped). `scripts/vendor.mjs` writes a three-line README that points at "its docs/INTEGRATION.md", so a game on 0.17 (Bricks) or 0.11.2 (Vättigt) reads a guide that describes 0.23, with other defaults.
- **Proposal:** hand-written `client/index.d.ts` and `server/index.d.ts` (options, events, rules hooks, the `room` object), shipped with the copy; they also catch most of finding 7 in an editor. The copy carries the reference part of the guide for its own version, or its README links to the guide at its tag.
- **Size:** medium (types), small (guide in the copy). No decision needed.

### 20. The demo is the kit's face, and looks like a test page

- **Saw:** a third style (finding 8), buttons 34 px high, six controls in one wrapping row above the game, a raw event log under it (`demo-phone-game.png`). It is English, as decided, and only the owner uses it, so this is last.
- **Why it matters:** it is where the owner tries each release on the phone and the iPad (the device tests), and it is what an agent copies from.
- **Proposal:** when finding 6's minimal examples exist, let the demo be "the full example" in the shared style: room code and Share first, the game, the controls, and the diagnostics folded away under *Details*.
- **Size:** medium. **Owner's decision** (look), low priority.

## Smaller notes

- The tab row sits directly on the first panel with no gap (the page's 16 px rhythm breaks there; visible in every admin screenshot).
- Folded panels in *Förbrukning* have an empty band under their heading (`admin-phone-forbrukning.png`).
- The same thing is spelt differently on the client and in server rules: `send(data, { to })` and `room.send(to, data)`; `setWelcomeState(data, { role })` and `setWelcomeState(data, role)`. "Off" is `null` for timers, `0` for limits and `false` for switches; say the rule once at the top of the options table.
- What every host-run game writes by hand (rejoin after a reload, resend state on `peer` join, clean the address) could be one optional helper; F-166 and F-167 already cover parts of it.
- Revoked and expired links say "visas i 14 dagar" in three headings; once is enough.

## Keep as it is

- The control-room style: lamps with a status word, the segmented On / Inga nya / Timer with the draining timer, the striped cover over the emergency stop (`admin-phone-spel.png`, `admin-desktop-spel.png`).
- Figures that fill in after the cards, and the meters with ring, seven days and "räcker hela dagen".
- Playtest Remote's size and pace (`remote-phone-test.png`), the folded flask, and the script strip.
- The notice box: impossible to miss, a drawn icon, one button (`notice-phone-warning.png`).
- The recording mark: small, out of the way, text on first show and on a tap (`recording-phone-text.png`, `recording-phone-mark.png`).
- For developers: a plain-language `text` on every refusal; one way in for a host (the `host` event); `on()` returning its own unsubscribe; an options file that loads outside Cloudflare, the smoke test in every copy and the Node rules harness; the stability table and the append-only GameApi; `send(…, { latest })` and the automatic pace.

## Suggested order

1. Faults and quick wins, no decision needed: findings 14, 17, 10 (if the owner confirms), 11, 12, and part (a) of 3.
2. The owner's testing flow: findings 1, 4, 5 and 2, as one run on the admin page.
3. The phone: findings 3 (b) and 9.
4. For the games' agents: finding 6, then 7, 18 and 19.
5. One look: finding 8, with 13, 15, 16 and 20 done in the same pass.
