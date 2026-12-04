# COOP UI prototype – test report

This report covers the automated verification of the COOP media-server UI prototype: Vue 3, Pinia, dockview, Bun and Electron. The prototype was built for usability testing. Every use case (UC1–UC10) and the Preview/Live flow (UF0) is exercised end to end. Each test drives the real UI with mouse and keyboard and checks two things: what the user sees, and the resulting application state (`window.__coop`: project document, runtime store and resolved output signal).

## Summary

| Suite | Tool | Result |
|---|---|---|
| Unit tests (`tests/unit`, 9 files) | `bun test` | **85 / 85 pass** (309 assertions) |
| End-to-end tests (`tests/e2e`, 15 spec files) | Playwright, Chromium, 1920 × 1080, 4 workers | **87 / 87 pass**, of which **16 are expected failures** documenting known issues (see below); 0 unexpected failures; wall time 4 min 45 s (see *Run time*) |
| Type check (app + specs) | `vue-tsc --noEmit` | clean |

An *expected failure* is a test that specifies the correct behaviour and is marked `test.fail()` because a known defect still breaks it. Playwright reports it as passing while it fails. Once the defect is fixed, the test is reported as an *unexpected pass*, which signals that the marker should be removed. No test is skipped.

## Coverage

| UC / UF | Spec | Steps covered | Result | Notes |
|---|---|---|---|---|
| UC1 Upload (UF1) | `uc01-upload.spec.ts` | Upload button, OS drag & drop onto a folder, palette and Ctrl+U; real metadata in Details; distribution badge and toolbar counter; an unplayable HAP `.mov` goes through Transcode, then appears and distributes | 4 / 4 | – |
| UC2 Find asset | `uc02-find-asset.spec.ts` | Search narrows the library and opens folders; empty result explained; type filter; folder collapse; palette "Jump to"; Details: versions, distribution per PC, "Used in" navigation | 4 / 4 + 1 expected failure | Escape on an open dropdown also clears the selection (I-4) |
| UC3 Assign content | `uc03-assign.spec.ts` | Playlist → target region / group (LIVE, re-target, undo); pre-flight warnings (offline PC, copy in progress); layer → target replaces a direct feed; "Send to region" from the context menu and the palette; Canvas drop → "Play directly" / "Add to timeline layer" (existing or new layer); drop on empty canvas | 5 / 5 | – |
| UC4 Order & timing | `uc04-order.spec.ts` | Playlist: drag reorder, add from the + menu, Delete, a playlist cannot contain itself; Timeline: add by drag, move, trim (Alt), split (S), Delete, Shift+Delete ripple; one labelled undo step per edit | 4 / 4 + 1 expected failure | A background conversion lands on the user's undo stack (I-3) |
| UC5 / UF2 Replace version | `uc05-replace.spec.ts` | Shorter version with "Shift following clips" and with "Keep positions"; longer version (Shift makes room, Keep cannot grow); Cancel changes nothing; Take to Live | 3 / 3 | – |
| UC6 Regions & mapping | `uc06-regions-mapping.spec.ts` | Create regions; group; connect one PC output to both members (handle → handle); crop each half in Region Selection; toolbar region / empty group; ungroup; Canvas: add regions, pick in view, Group without moving anything, click selects the group, double-click drills into the region, Ungroup + undo | 3 / 3 + 2 expected failures | Duplicate Group / Ungroup commands (I-5); a rotated region collapses when grouped (I-6) |
| UC7 Group sync | `uc07-group-sync.spec.ts` | Playlist on a group plays on every member; layer routed to the group in Preview goes LIVE only after Take to Live; one member PC offline drops only its region; Canvas group label spans its members, partial loss flagged ("1 of 3 not live") | 4 / 4 | – |
| UC8 Organise devices | `uc08-organise.spec.ts` | Folder counts and problem badges; drag a PC onto a folder + undo; new folder with inline name; bulk "Move to folder…" and back to top level | 4 / 4 | – |
| UC9 Fault handling | `uc09-fault.spec.ts` | PC drops out (moderator panel): toolbar count, folder badge, regions lose LIVE, failed / waiting copies; assistant diagnosis with Restart chip; restart from PC Details (offline → booting → online, honours simulation speed); UC9 scenario and palette suggestions | 4 / 4 | – |
| UC10 Find a PC | `uc10-find-pc.spec.ts` | Search by IP, MAC prefix, GPU model, OS (collapsed folders open, empty result + Clear filters); Details: IP, MAC, OS, version, GPU model / driver, warning reason; keyboard (↓, Enter); outputs → mapped regions, warped flag, click opens Mapping; UC10 scenario; palette finds a PC by IP | 4 / 4 | – |
| UF0 Preview / Live | `uf0-preview-live.spec.ts` | Pending count, outputs unchanged until Take to Live; Discard; leave-Preview prompt; Live mode publishes each edit; LIVE pill; Canvas Preview badge and read-only Live output | 4 / 4 | – |
| Precomps (nesting) | `precomp.spec.ts` | Timeline dropped into Main Show as a clip; trim, split, step in (double-click, Ctrl+↓, menu) and out (Ctrl+↑, breadcrumb); playlist as a clip opens the Playlist editor; self-nesting and indirect cycles refused for timelines and playlists, without an undo step | 3 / 3 | – |
| Context menus | `context-menus.spec.ts` | Asset, clip, PC, region, playlist × {Rename from menu, F2 rename (Escape cancels), Duplicate, Delete + toast Undo}; menu lists shortcuts; right-click selects | 11 / 11 + 11 expected failures | Duplicate broken for every kind (I-1); double inline editors on rename (I-2); Escape does not close the menu (I-4) |
| Shortcuts | `shortcuts.spec.ts` | Ctrl+K, Ctrl+J, Alt+1…4, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Space (only with the timeline focused), S (not while typing), Delete / Backspace, ?, Ctrl+Shift+P, Escape closes the palette | 13 / 13 + 1 expected failure | Escape does not close the shortcuts overview (I-4) |
| Shell | `shell.spec.ts` | Workspaces switch by button and Alt+1…4 | 1 / 1 | – |

## Defects fixed during testing

Each fix was small and made in module code, one commit each:

| Commit | Module | Fix |
|---|---|---|
| `fix(media)` | media | The Asset Browser type filter now also applies to conversion placeholders. |
| `fix(timeline)` | timeline | The layer re-route toast no longer repeats the region name. |
| `fix(devices)` | devices | Restart / wake sequences follow the simulation speed, like distribution and transcode. |
| `fix(palette)` | palette | Moderator "Mark as missing" really fails the copy (the command received the wrong target). |
| `fix(palette)` | palette | PC entries keep their IP as hint, so the palette finds a PC by IP (UC10). |
| `fix(playlist)` | playlist | A refused add or paste (would contain itself) no longer leaves an empty undo step. |
| `fix(timeline)` | timeline | Clicking a clip or the ruler takes focus out of a text field. Previously, S / Delete / Space typed into the field the user had searched in. |

## Known issues (open)

Each issue lies in shared code (`src/core`, `src/ui`, `src/shell`) or spans modules, so it is left to the lead. Every one is pinned by an expected-failure test, except where noted.

### Major

- **I-1 Duplicate does nothing (all object kinds).** Ctrl+D and the context-menu item both fail. `duplicateEntity()` (`src/core/entities.ts`) calls `structuredClone()` on reactive proxies and throws `DataCloneError`. Because the throw happens inside `pj.commit`, a snapshot is also left on the undo stack without a history tick. Fix: clone `toRaw(x)` (or JSON-clone).
- **I-2 Inline rename is unreliable for assets, playlists and regions.** Every `InlineName` that shows the entity switches to edit mode at once: the asset row and Asset Details, the playlist row and Playlist Details, the region row and its Mapping graph node. The inputs steal focus from each other, and the first blur ends the rename. In the Setup workspace a region cannot be renamed at all. From the context menu, Reka additionally returns focus to the trigger row after the item is chosen, which blurs the input too (`src/ui/InlineName.vue`, `src/ui/EntityMenu.vue`). PCs and clips rename correctly.
- **I-3 Background commits on the user's undo stack.** A conversion that finishes in the background (`finishJob`, "New version of …") is recorded with `pj.commit`. Ctrl+Z then reverts it instead of the user's last edit, and snapshot undo of earlier steps silently drops it (core store + media).
- **I-4 Escape is swallowed by the global "Deselect" shortcut.** `edit.escape` (`src/core/shortcuts.ts`) calls `preventDefault()` on Escape at window level. Reka layers ignore a prevented Escape, so context menus and the shortcuts overview do not close. Closing a dropdown with Escape also clears the selection, which empties Details. Fix: skip `edit.escape` while a menu, dialog or listbox is open.
- **I-5 Duplicate Group / Ungroup commands.** `region.group` / `canvas.group` (Ctrl+G; `canvas.group` is global) and `region.ungroup` / `canvas.ungroup` (Ctrl+Shift+G) coexist, so a group's context menu lists Ungroup twice (mapping × canvas).
- **I-6 Grouping a rotated region collapses it in the Canvas front view.** Seed `r_1` is rotated 90° about Y. Its group pose applies the rotation that the top-level board ignores, so the region turns into a sliver, and double-clicking that member deselects (canvas).

### Minor

- **I-7 Clip and cue rename use `window.prompt()`.** Clips and cues have no inline label, so Rename falls back to a browser prompt (`src/shell/coreCommands.ts`). Electron does not implement `window.prompt()`, so in the desktop build these renames do nothing. The browser build works and is tested. (No expected-failure test: the e2e suite runs in Chromium.)
- **I-8 Duplicate test id `region-group`.** The id is used on both the Regions & Feeds footer button and the Region Details select.
- **I-9 New Canvas regions are placed off-screen.** They appear to the right of the view, with no automatic framing.
- **I-10 Misleading wording and menu entries in the playlist "+" menu.** The menu offers timelines that would create a cycle (e.g. Main Show inside Lobby Loop) and then refuses with "A playlist can't contain itself", although the cause is indirect.
- **I-11 (design note) New-folder button moves the selection.** The "New folder" button in the PC/Display tree moves the current selection into the new folder.
- **I-12 (cosmetic) Copy suffix after the extension.** A duplicated asset would be named `Logo_Reveal.mov copy`, with the suffix after the file extension.

## Run time

The measured environment was a 4-core VM with no GPU: Chromium renders WebGL in software (SwiftShader). There, `bun run e2e` takes 4 min 45 s with 4 workers, above the 3-minute target. Breakdown:

- The tests add up to 1 073 s, so 4 fully parallel workers need about 268 s.
- The 71 regular tests average 11 s each. Most of that is CPU contention: the seeded show plays from boot, so every page decodes video and the 3D Canvas renders at ~30 fps in software.
- The 16 expected failures add 266 s of test time (about 66 s of wall time), because they wait for their assertion timeouts.

Possible remedies are a machine with a GPU, or pausing the show at boot in specs that do not depend on playback. The latter changes what most specs observe, so it is left as a decision for the lead.

## How to run

```bash
bun install
bunx playwright install chromium   # once
bun test tests/unit                # unit tests (~0.4 s)
bun run typecheck                  # vue-tsc, includes the specs
bun run e2e                        # builds, serves on :4173 (vite preview), runs Playwright with 4 workers
bunx playwright test tests/e2e/uc03-assign.spec.ts   # a single spec
E2E_PORT=4199 bun run e2e          # use another port (reuses a preview server already running there)
```

The specs wait on application state (`expect.poll` over `window.__coop`) rather than on fixed delays. Simulated distribution and transcode run 10× faster by default. Specs that walk an undo chain run in real time, so that background conversions do not interleave (I-3). Vite allows only one preview server per project, so stop any running `vite preview` before `bun run e2e`, or point `E2E_PORT` at it.
