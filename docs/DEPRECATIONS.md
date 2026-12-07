# What is on its way out, and which versions games use

Owner's decision 2026-11-19: something is removed only when no game still uses it, and the list is checked regularly so clean-ups happen. How (also in `docs/HANDOFF.md` under *Decisions*):

1. It is first marked as on its way out (here, and *deprecated* in `docs/INTEGRATION.md`).
2. Before removing, check which network-kit versions are in use: the game cards on the admin page show the version each connected game reports, and the table below lists the games' copies (check their repositories, `vendor/network-kit/VERSION` or the update workflow's issues).
3. It is removed in a release whose changelog says so (with an upgrade guide for a game's own copy). `tests/compat/gameapi.mjs` then only covers the versions still in use.

**When to check:** at every MINOR release, and in the monthly check (see *One-time actions* in `docs/HANDOFF.md`). Update the tables then.

## Versions in use (2026-12-07, monthly check)

| Game | network-kit in its copy | Uses the admin page | Uses Playtest |
| --- | --- | --- | --- |
| Vättigt | 0.11.2 (unchanged since 2026-11-19) | yes (`admin`, service binding) | no |
| Bricks | 0.17.0 (its update workflow is installed) | yes | no |
| Critical ST8 | 0.22.0 (main and dev) | yes | yes, on nk-admin.trythis.one (Critical F-316) |
| Buzzy | 0.22.0 (`buzzy-live-pilot`, the room Worker `buzzy-rooms`) | yes | planned (Buzzy #450) |
| geo-kit | not readable from this session (its session said: client-only copy, 0.22.0, Playtest without rooms) | no | planned (D-168) |
| Boomers | none (parked) | – | – |
| The demo (`examples/demo`) | the current version | yes | yes |

Checked at the 0.19.0 release (2026-11-20): nothing removed, nothing new marked; `recorder.stop()` became a pause and `close()` ends it (no game had taken 0.18). Checked at the 0.18.0 release (2026-11-19): nothing removed, nothing new marked. The Recorder's badge became a button and its label changed; no game relied on it.

## On its way out

| What | Marked | Still used by | Remove when | Item |
| --- | --- | --- | --- | --- |
| The workers.dev addresses of the admin page and the demo (`network-kit-admin.l8p1.workers.dev`, `network-kit-demo.l8p1.workers.dev`); use nk-admin.trythis.one and nk-demo.trythis.one | 0.16.0 | the demo's and Playtest's admin address in games' copies up to 0.16, Critical's instructions, the docs | when no game's copy or page uses them; then set `workers_dev: false` so the firewall cannot be gone around | – |
| The `gate` option of `createRoomServer` (use `admin`) | 0.15.1 | nothing (checked 2026-12-07: Vättigt, Bricks, Critical and Buzzy pass `admin`; copies keep their own version, so removing it only affects a game when it updates) | can go now (D-171, waiting for the owner's "Kör") | D-171 |
| Stored rooms of shape 1 (`STATE_DROPPED`) | 0.2.0 | nothing | already closed; keep the entry | – |

## Removed

| What | Removed in | Note |
| --- | --- | --- |
| Playtest paths without a version (`/playtest/check`, `/report`, `/image`, `/upload-key`, `/read`, `/keep`) | 0.17.0 | F-114; no game had taken 0.14 |
| Playtest data from 0.14.0 in the admin page's main store | 0.17.0 (deleted once at the first settings read) | F-114 |
