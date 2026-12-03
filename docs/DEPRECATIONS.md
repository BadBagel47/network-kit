# What is on its way out, and which versions games use

Owner's decision 2026-11-19: something is removed only when no game still uses it, and the list is checked regularly so clean-ups happen. How (also in `docs/HANDOFF.md` under *Decisions*):

1. It is first marked as on its way out (here, and *deprecated* in `docs/INTEGRATION.md`).
2. Before removing, check which network-kit versions are in use: the game cards on the admin page show the version each connected game reports, and the table below lists the games' copies (check their repositories, `vendor/network-kit/VERSION` or the update workflow's issues).
3. It is removed in a release whose changelog says so (with an upgrade guide for a game's own copy). `tests/compat/gameapi.mjs` then only covers the versions still in use.

**When to check:** at every MINOR release, and in the monthly check (see *One-time actions* in `docs/HANDOFF.md`). Update the tables then.

## Versions in use (2026-11-19)

| Game | network-kit in its copy | Uses the admin page | Uses Playtest |
| --- | --- | --- | --- |
| Vättigt | 0.11.2 (F-043 connected it to the admin page 2026-11-18) | yes | no |
| Bricks | 0.17.0 (Bricks T-011, 2026-11-19; its update workflow is installed) | yes | no |
| Critical ST8 | none yet (0.15.1 planned, its D-288) | not yet | planned |
| Buzzy | none yet | – | – |
| The demo (`examples/demo`) | the current version | yes | yes |

Checked at the 0.19.0 release (2026-11-20): nothing removed, nothing new marked; `recorder.stop()` became a pause and `close()` ends it (no game had taken 0.18). Checked at the 0.18.0 release (2026-11-19): nothing removed, nothing new marked. The Recorder's badge became a button and its label changed; no game relied on it.

## On its way out

| What | Marked | Still used by | Remove when | Item |
| --- | --- | --- | --- | --- |
| The workers.dev addresses of the admin page and the demo (`network-kit-admin.l8p1.workers.dev`, `network-kit-demo.l8p1.workers.dev`); use nk-admin.trythis.one and nk-demo.trythis.one | 0.16.0 | the admin page's: nothing known (2026-12-03: Critical moved its `PLAYTEST_ADMIN` to nk-admin.trythis.one, Critical F-316; Buzzy never used it). The demo's: nothing from 0.23 (network-kit's own uses moved, the demo's `workers_dev: false`, F-165 step 1, owner's decision 2026-12-03) | the admin page's now (F-165 step 3, waiting for the owner's "Kör") | F-165 |
| The `gate` option of `createRoomServer` (use `admin`) | 0.15.1 | no game known; check before removing | 1.0, or earlier when no copy uses it | – |
| Stored rooms of shape 1 (`STATE_DROPPED`) | 0.2.0 | nothing | already closed; keep the entry | – |

## Removed

| What | Removed in | Note |
| --- | --- | --- |
| Playtest paths without a version (`/playtest/check`, `/report`, `/image`, `/upload-key`, `/read`, `/keep`) | 0.17.0 | F-114; no game had taken 0.14 |
| Playtest data from 0.14.0 in the admin page's main store | 0.17.0 (deleted once at the first settings read) | F-114 |
