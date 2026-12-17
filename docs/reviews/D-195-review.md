# D-195: review of network-kit 0.20–0.23 before 0.23.0 is published

- **Date:** 2026-12-17
- **Reviewed:** everything between the tag `v0.19.0` and `develop` at `6a02c30` (0.23.0; `git diff v0.19.0..origin/develop`, 63 files). Weighed most: Open test with a key per switch-on, the Recorder and the Playtest client with scripted tests and start addresses, tester links made by the agent, the room count for tester links (B-160), the room server's new options, and the deploy workflows.
- **How:** read only, by a session that did not build the kit. Nothing in the repository was changed except this file. One finding was confirmed by running the real code in Node with an in-memory store (marked *confirmed by running*; the output is at the end). Nothing was tried against the deployed Workers, Cloudflare or any secret. Cloudflare's limits are taken from `admin/limits.js`.
- **Tests:** `npm ci` and `npm test`: 246 of 246 unit tests pass. The compatibility, integration and browser suites were not run.
- **Finding labels** (ROOM, PRIV, REC, HOST, PT, KEY, WF, OPS, DOC) are local to this document. Findings of D-093 and D-122 and items already in the backlog are not repeated.

## Summary

The fixes from D-122 hold. Open test now needs the key of the current switch-on and the page's own origin, each visitor has a share of the day, the Recorder stops when it is refused, reports keep the address without secrets, and the workers.dev addresses are closed. The agent's tester links are sealed before they reach the repository, and nothing readable goes to a log. The new room options are small, off by default where they change behaviour (except the hidden-host handover, which the owner chose), and covered by unit tests.

Nothing found is High. One thing should be fixed before *Publicera*, because it removes a quota protection that D-093 and D-122 built:

1. **A tester link now switches off every count of new rooms** (ROOM-1): not only the per-visitor limit, as the changelog and the guide say, but also the game's own 60 an hour, and for any game, not only the link's.

Two more are worth doing soon, since they are about what is promised to players and visitors:

2. **Open test keeps each visitor's address in clear** in the Playtest store, and *Ta bort allt från Öppet test* leaves it (PRIV-1).
3. **In server-run rooms the other players are not told that someone records** unless the game passes the word on itself (REC-1); the guide's privacy text says the kit does it.

| # | Finding | Severity | Size | Owner's decision |
| --- | --- | --- | --- | --- |
| ROOM-1 | A tester link skips every room count, for any game | Medium | Small | Yes (the caps) |
| PRIV-1 | Open test stores visitors' addresses in clear, with no sure clean-up | Medium | Small | No |
| REC-1 | Server-run rooms: nobody else is told about a recording | Medium | Medium | Yes |
| HOST-1 | The hidden-host handover also acts in the lobby, e.g. while the creator shares the link | Low | Small | Yes |
| REC-2 | The recording notice can be shown or cleared by another participant's message | Low | Small | No |
| PT-1 | A start address (`&kor`) runs a script from any link, with no tap | Low | Small | Yes |
| PT-2 | A script waiting for its start address has no time limit | Low | Small | No |
| PT-3 | A link with `#nk-tester=` replaces a working tester link before it is checked | Low | Small | No |
| KEY-1 | The read key now also makes tester links, for any game name | Low | Small | No |
| WF-1 | The sealed link's file name: preview and live share it, and it can meet a game's reports file | Low | Tiny | No |
| DOC-1 | `banMakesPrivate: false`: say plainly that the ban is then easy to get past | Low | Tiny | No |
| OPS-1 | Smaller points on the deploys | Low | Tiny | No |

## Findings

### ROOM-1 (Medium): a tester link skips every room count, for any game — *confirmed by running*

**Where:** `admin/gameapi.js:33–38`, `admin/playtest.js:674–678` (`/tester-valid`), `src/server/worker.js:205–215`, `src/client/room.js:221–226`, `src/client/admin-pass.js:36–43`.

**What happens.** `roomCreated(game, visitor, tester)` answers `{ ok: true }` as soon as the token is a working tester link, before the main store is asked at all. So:

- the game's own limit (60 new rooms an hour, F-098) is skipped too, not only the per-visitor one (6 an hour, 20 a day). The changelog and the guide (section 11) say only the per-visitor limit;
- the link's game is never compared with the game that makes the room: a tester link for one game lifts the limits in every game connected to the admin page;
- nothing is counted, so the admin page shows nothing and the log says nothing.

What is left is the room server's own brake, 10 new rooms a minute per address and Worker instance (`limits.createsPerMinute`): up to about 14,000 rooms a day from one address, more from several. Each new room is a Durable Object with stored rows and an alarm, against 100,000 room requests and 100,000 rows written a day for the whole account, so one link can use up the day for every game.

**How likely.** It needs a working tester link. Those go to friends, live up to 90 days, travel in chats as a whole address, and the browser sends the token by itself with every new room, so no skill is needed beyond a loop that makes rooms. A friend's mistake (a script that restarts) is more likely than malice. The agent's links (a day at most) carry the same power.

**Fix.** Keep the exemption the owner asked for (Q35), but count:

1. In `gameApi.roomCreated`, when the link is valid, still call the main store with `{ game, visitor, tester: true }`; `AdminStore.roomCreated` then skips only the two per-visitor checks and keeps `rc:<game>:<hour>` and its limit of 60.
2. Count rooms per tester link and day in the Playtest store (the `ptn:` record already exists; add `room`), with a cap such as 200 a day; over it, fall back to the normal count.
3. The link's game: tester links use the game's Playtest name (`demo`), GameApi the Worker's name (`network-kit-demo`), so they cannot simply be compared. Either let the game's Worker pass its Playtest name, or leave it and rely on 1 and 2.
4. A unit test: a tester link does not get past the game's hourly limit, and the per-link cap holds.

**Size:** small. **Owner's decision:** the per-link cap (recommended: 200 rooms a day per link, and the game's 60 an hour stays; a script run makes one room, so *Kör igen* is not in the way).

### PRIV-1 (Medium): Open test stores visitors' addresses in clear, with no sure clean-up

**Where:** `admin/playtest.js:327` (`ptv:<game>:<visitor>:<day>`), `:565–591` (`clean`), `:279–298` (`removeOpenData`); the visitor comes from `admin/worker.js:157`.

**What happens.** The per-visitor share of Open test (B-123) is kept under a key that holds the visitor's IP address as it is (IPv6 by its /64). B-129 gave the room count a salted hash for exactly this reason (D-122 PRIV-2); this record did not get it. The keys go when `clean()` runs and they are two days old, but `clean()` only runs when a report or a batch arrives or the owner or the agent reads the lists, so after a test evening the addresses stay until Playtest is next used. *Ta bort allt från Öppet test* does not remove them, and the guide's privacy text (section 13) does not mention them.

**How likely.** Every Open test visitor who sends anything leaves one. Nobody but the owner's account can read the store, so the risk is the promise, not a leak: strangers' addresses kept longer than said.

**Fix.** Hash the visitor with a random salt kept in the store and the day, as `AdminStore.roomCreated` does; delete `ptv:<game>:` in `removeOpenData` and when a test is switched on again; run `clean()` from `openTests()` too (the admin page asks it) or from an alarm. Add a line to the guide's privacy section.

**Size:** small.

### REC-1 (Medium): in server-run rooms nobody else is told about a recording

**Where:** `src/client/room.js:1054–1062` (`announceRecording`), `src/server/room-core.js:1525–1530` (`relay`), `docs/INTEGRATION.md` section 11 (*Telling the others*) and section 13.

**What happens.** The notice travels as a normal room message with `__nk: 'recording'`. In a server-run room every message goes to the game's rules (`onMessage`), never to the other players, so the rules get an object they do not know and nobody sees *● REC*. Section 11 says so in its last sentence ("such a game passes it on itself"), but section 13 says without exception that "other players in a room are told by the kit", and the owner's decision (Q20) was that the kit tells them. A participant in a role that may not send (a viewer) cannot announce either, in any room.

**How likely.** Certain for every server-run game that attaches the Recorder and has not built the relay itself; Vättigt is server-run, and Buzzy's quiz rooms will be.

**Fix.** Let the room carry the word in both modes: a small command (`cmd: 'recording'`, on / lookback) that the room keeps per participant in memory and in the room state it already broadcasts, sends to everyone and to whoever joins or returns, and clears when the participant is gone. The client then no longer needs the host to pass it on, which also closes REC-2. Until then, change section 13 to say what holds.

**Size:** medium (room, client, harness, tests, guide). **Owner's decision:** yes, it changes what players see in server-run games (recommended: build it; it is what Q20 asked for).

### HOST-1 (Low): the hidden-host handover also acts in the lobby

**Where:** `src/server/room-core.js:1199–1209` (`watchHiddenHost`), `:478–484`.

**What happens.** With `takeover` on, a host whose page has been hidden 10 seconds hands over to the first participant whose page shows. Nothing asks whether a game is running. The most common hidden host is the creator who has just made the room and switched to a chat app to send the invitation: the first friend who opens the link becomes host 10 seconds later, before anything has started. The owner's rights stay, but a game that shows its start button or settings to the host now shows them on the friend's device. The successor is also the first in the room's list, not the host's chosen order (`setSuccessors`); that part belongs to F-162.

**How likely.** High on phones for games with `takeover` (Critical), every time a room is shared from the host's own device.

**Fix.** Hand over only while a game runs (`this.inGame()`), or use a longer time in the lobby (e.g. two minutes). One line and a unit test.

**Size:** small. **Owner's decision:** yes (recommended: only while a game runs).

### REC-2 (Low): the recording notice can be shown or cleared by another participant

**Where:** `src/client/room.js:1064–1070` (`recordingHeard`).

**What happens.** A message with `__nk: 'recording'` and `by: <id>` is believed whoever sent it. A participant can send the host `{ on: false, by: <the recorder> }` and the host's notice goes away while the recording continues, or `{ on: true, by: … }` to show a false *● REC*. In rooms where a role sends to all (`sendsTo: 'all'`) it reaches everyone. A changed host can leave the word out for all; that cannot be stopped in a host-run room.

**How likely.** Low among friends; it matters because the notice is the privacy promise.

**Fix.** Believe `by` only in messages from the host (`from === this.room.hostId`); otherwise use `from`. Solved for good by REC-1's fix.

**Size:** small.

### PT-1 (Low): a start address runs a script from any link, with no tap

**Where:** `src/client/playtest.js:470–471`, `:590–601`.

**What happens.** In a browser with a tester link, opening the game's page with `?playtest=<id>&kor` runs that test's script at once: it presses keys and buttons in the game, makes rooms, takes a screenshot and sends a report. Any web page, chat message or QR code can carry such an address; it need not come from the agent. The script itself is the game's own, so nothing foreign runs, but a tester can be made to run tests and send reports without meaning to (at most 200 reports a day per link), and each run makes a room (see ROOM-1).

**How likely.** Low; it needs someone who knows the test ids and gets a tester to open a link.

**Fix.** Run at once only when the same address also brought the tester link (`#nk-tester=`, as the agent's links do); otherwise open the test with *Kör skriptet* ready, one tap away.

**Size:** small. **Owner's decision:** yes, it changes Q29 slightly (recommended as above: the agent's links still start by themselves).

### PT-2 (Low): a script waiting for its start address has no time limit

**Where:** `src/client/playtest.js:1043–1052` (`startScript`), `:597–604`.

**What happens.** *Kör* on a test with a start link saves `autoRun` with the test in the tab's storage and goes to the link. If that page never shows Playtest-rutan (another path, a failed load, a page without Playtest), the mark stays, and the script starts by itself the next time any page with Playtest loads in that tab, perhaps much later and in the middle of something else.

**Fix.** Save the time with the mark and ignore it after about a minute.

**Size:** small.

### PT-3 (Low): a link with `#nk-tester=` replaces a working tester link before it is checked

**Where:** `src/client/playtest.js:365–377`, `:393–397`.

**What happens.** The token from the address is saved over the one the browser has, and only then checked; a refused one is deleted. So any link with `#nk-tester=pt_x.y` signs a tester's browser out of Playtest (the panel is gone until the owner sends the link again), and a link with someone else's working token makes the browser report under that person's name. The code is older than this review's range, but start addresses and the agent's links make opening such links an everyday thing now, and it was not in D-093 or D-122.

**Fix.** Check the new token first; keep the old one when the new is refused.

**Size:** small.

### KEY-1 (Low): the read key now also makes tester links, for any game name

**Where:** `admin/worker.js:159–173`, `admin/playtest.js:166–175`, `.github/workflows/playtest-link.yml:76`.

**What happens.** `PLAYTEST_READ_KEY` was a key for reading; from 0.23 it also makes tester links. The limit is 10 a game a day, but the game is any well-formed name, so the number of links is not limited, and each link has its own day's allowance (200 reports, 100 pictures, 1,500 batches) and, until ROOM-1 is fixed, unlimited rooms. The key is derived from the deploy token and lives only in the workflow, so only someone who can start workflows here has it; that is already a trusted circle.

**Fix.** Count the agent's links per day over all games too (e.g. 30), or accept only games that are connected or already have a tester link. Call the key what it is in the comments and in `docs/ADMIN.md` (it reads and makes day-long links). Note for operations: when the deploy token is changed, the admin page must be deployed once before the workflows can read again.

**Size:** small.

### WF-1 (Low): the sealed link's file name

**Where:** `.github/workflows/playtest-link.yml:91`, `playtest-reports.yml:177–178`.

A link for the preview and one for the live admin page are both kept as `<game>-link.txt`, so one replaces the other; the reports use `preview-` for this. A game whose name ends in `-link` would share its reports file with another game's link. Use `preview-` here too and a name no game can have (e.g. `<game>.link.txt`).

**Size:** tiny.

### DOC-1 (Low): `banMakesPrivate: false`

**Where:** `src/server/room-commands.js:156–162`, `docs/INTEGRATION.md:139`.

With `false` the code and the links keep working and only the banned identity is refused. The identity is a random key in the browser's storage, so the banned person is back after clearing the site's data or in a private window. That is the intended trade for a code on a big screen, but the guide should say it in one sentence, so a game does not choose it thinking the ban still holds.

**Size:** tiny.

### OPS-1 (Low): smaller points on the deploys

- **The checks now depend on `TRYTHIS_COUNTRY_BYPASS`** (`deploy-admin.yml:100–128`, `deploy-demo.yml`): with the workers.dev addresses closed, every check goes to trythis.one. If the secret is missing or changed, the job fails after the deploy has already happened, so the page is published and the run is red. A notice that says exactly this would save a search.
- **The account id in a public log** (`deploy-admin.yml:62–66`, `preview.yml`): when `CLOUDFLARE_ACCOUNT_ID` is not a secret it is looked up and passed with `--var`, and wrangler prints the Worker's variables at deploy. An account id is not a secret by itself, but the repository is public; `echo "::add-mask::$CLOUDFLARE_ACCOUNT_ID"` before the deploy costs nothing. Not seen in a log (the session cannot read them).
- **`room.store`** (`src/server/room-core.js:280–294`): 20 keys of up to `maxSnapshotBytes` each per room, written part by part, outside the room's message budget. Only the game's own rules can call it, so it is the game's responsibility; a line in the guide ("store when the value changes, never per message") is enough.

## Checked and found fine

- **Open test (B-123, B-127):** a new key per switch-on (9 random bytes), compared together with the browser's `Origin` on `/open` and on every later request through the `pto_` token; an empty origin never matches; switching off ends it at once and the page asks again at every load. Caps per game and per visitor, smaller reports and batches, Playtest Remote and scripts refused for Open test. Without a browser the `Origin` can be forged by someone who has the key, but the per-game caps still hold (50 reports, 100 pictures, 300 batches a day).
- **Paths:** `/tester-valid` and `/testers/agent` cannot be reached from outside (`/playtest/v1/*` passes on a fixed list; `/api/*` needs the owner's session and the same origin). The read key is compared in constant time and wrong keys are braked.
- **Reports with a script part:** every field is cut to known names and lengths (`cleanScript`), inside the 64 kB cap; the admin page and Playtest Remote draw them as text, never as HTML.
- **Scripted tests:** a script is a function in the game's own test list; Playtest Remote and a start address can only choose a test by its id, answer Ja or Nej and stop. Nothing from the room or the address is run as code. The remote's room needs a tester link to open and its code to join, as before.
- **The agent's tester link:** inputs reach the shell only through the environment and are checked; the read key and the country-rule secret are masked; the link is sealed (AES-256-GCM, the key under RSA-OAEP) before it is written anywhere; it lasts a day at most, is marked *Från agenten* and can be revoked. The country-rule header is only sent to the fixed trythis.one addresses.
- **Addresses in reports and recordings (D-134):** no fragment, no values for `record`, `report` or anything named key, token, pass or secret.
- **The room count (B-129):** per hour and per day, with a salted hash of the visitor, cleaned after two days.
- **Room options:** `ownerSecondTab` compares the owner key in constant time and only acts while the owner's seat is in use; `closeAfterOwnerAwayMs` is cleared whenever the owner returns or ownership moves; `handoverWhenHiddenMs` checks again when its timer fires and cannot be set off by another participant (apart from HOST-1); the `backlog` event is local to the client; room codes and ids are unbiased.
- **Deploys (F-164, F-165):** no `--domain` anywhere; `workers_dev` and `preview_urls` are false for the admin page, the demo and both previews; the preview has its own password, read key and storage; the preview and the admin deploy wait for the unit tests.

## Recommended order

1. Before *Publicera*: ROOM-1.
2. Soon after, in one run: PRIV-1, REC-2, PT-2, PT-3, WF-1, DOC-1, OPS-1, KEY-1.
3. After the owner's answers: REC-1, HOST-1, PT-1.

## Output of the proof (ROOM-1)

The real `PlaytestStore` and `gameApi` with an in-memory store; the main store's stand-in allows six rooms and then refuses, as the per-visitor limit does.

```
tester link for game-a, rooms asked for game-b: 500 of 500 allowed; the main store's count was asked 0 times
without the link: 6 of 20 allowed
```
