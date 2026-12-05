# COOP UI prototype – test report

This report covers the automated verification of the COOP media-server UI prototype: Vue 3, Pinia, dockview, Bun and Electron. The prototype was built for usability testing. Every use case (UC1–UC10) and the Preview/Live flow (UF0) is exercised end to end. Each test drives the real UI with mouse and keyboard and checks two things: what the user sees, and the resulting application state (`window.__coop`: project document, runtime store and resolved output signal).

## Summary

| Suite | Tool | Result |
|---|---|---|
| Unit tests (`tests/unit`, 13 files) | `bun test` | **113 / 113 pass** (418 assertions) |
| End-to-end tests (`tests/e2e`, 20 spec files) | Playwright, Chromium, 1920 × 1080, 4 workers | **117 / 117 pass**, no expected failures, none skipped; wall time 5 min 54 s (see *Run time*) |
| Desktop smoke (`tests/electron`) | Playwright `_electron`, xvfb | **1 / 1 pass**: window opens, a real file uploads with metadata, clip rename through the in-app dialog |
| Type check (app + specs) | `vue-tsc --noEmit` | clean |

During QA, 16 tests were marked as *expected failures* (`test.fail()`): each specified the correct behaviour that a known defect still broke. All of those defects (I-1 … I-7) are now fixed and the markers removed, so every test asserts the correct behaviour and passes.

## Coverage

| UC / UF | Spec | Steps covered | Result | Notes |
|---|---|---|---|---|
| UC1 Upload (UF1) | `uc01-upload.spec.ts` | Upload button, OS drag & drop onto a folder, palette and Ctrl+U; real metadata in Details; distribution badge and toolbar counter; an unplayable HAP `.mov` goes through Transcode, then appears and distributes | 4 / 4 | – |
| UC2 Find asset | `uc02-find-asset.spec.ts` | Search narrows the library and opens folders; empty result explained; type filter; folder collapse; palette "Jump to"; Details: versions, distribution per PC, "Used in" navigation | 5 / 5 | – |
| UC3 Assign content | `uc03-assign.spec.ts` | Playlist → target region / group (LIVE, re-target, undo); pre-flight warnings (offline PC, copy in progress); layer → target replaces a direct feed; "Send to region" from the context menu and the palette; Canvas drop → "Play directly" / "Add to timeline layer" (existing or new layer); drop on empty canvas | 5 / 5 | – |
| UC4 Order & timing | `uc04-order.spec.ts` | Playlist: drag reorder, add from the + menu, Delete, a playlist cannot contain itself; Timeline: add by drag, move, trim (Alt), split (S), Delete, Shift+Delete ripple; one labelled undo step per edit | 5 / 5 | – |
| UC5 / UF2 Replace version | `uc05-replace.spec.ts` | Shorter version with "Shift following clips" and with "Keep positions"; longer version (Shift makes room, Keep cannot grow); Cancel changes nothing; Take to Live | 3 / 3 | – |
| UC6 Regions & mapping | `uc06-regions-mapping.spec.ts` | Create regions; group; connect one PC output to both members (handle → handle); crop each half in Region Selection; toolbar region / empty group; ungroup; Canvas: add regions, pick in view, Group without moving anything, click selects the group, double-click drills into the region, Ungroup + undo | 5 / 5 | – |
| UC7 Group sync | `uc07-group-sync.spec.ts` | Playlist on a group plays on every member; layer routed to the group in Preview goes LIVE only after Take to Live; one member PC offline drops only its region; Canvas group label spans its members, partial loss flagged ("1 of 3 not live") | 4 / 4 | – |
| UC8 Organise devices | `uc08-organise.spec.ts` | Folder counts and problem badges; drag a PC onto a folder + undo; new folder with inline name; bulk "Move to folder…" and back to top level | 4 / 4 | – |
| UC9 Fault handling | `uc09-fault.spec.ts` | PC drops out (moderator panel): toolbar count, folder badge, regions lose LIVE, failed / waiting copies; assistant diagnosis with Restart chip; restart from PC Details (offline → booting → online, honours simulation speed); UC9 scenario and palette suggestions | 4 / 4 | – |
| UC10 Find a PC | `uc10-find-pc.spec.ts` | Search by IP, MAC prefix, GPU model, OS (collapsed folders open, empty result + Clear filters); Details: IP, MAC, OS, version, GPU model / driver, warning reason; keyboard (↓, Enter); outputs → mapped regions, warped flag, click opens Mapping; UC10 scenario; palette finds a PC by IP | 4 / 4 | – |
| UF0 Preview / Live | `uf0-preview-live.spec.ts` | Pending count, outputs unchanged until Take to Live; Discard; leave-Preview prompt; Live mode publishes each edit; LIVE pill; Canvas Preview badge and read-only Live output | 4 / 4 | – |
| Precomps (nesting) | `precomp.spec.ts` | Timeline dropped into Main Show as a clip; trim, split, step in (double-click, Ctrl+↓, menu) and out (Ctrl+↑, breadcrumb); playlist as a clip opens the Playlist editor; self-nesting and indirect cycles refused for timelines and playlists, without an undo step; the playlist + menu offers only items that cannot loop | 3 / 3 | – |
| Region output as a clip | `region-source.spec.ts` | Region 1 dragged from Regions & Feeds onto a new layer becomes a LIVE OUTPUT clip (Details shows its live picture); routing the layer to Stěna puts Region 1's media on every wall region and its files on the wall's PCs; dropping it on a layer that feeds Region 1 is refused (feedback loop); "Add output to Main Show" from the region's menu | 1 / 1 | Unit: `region-source.test.ts` (placement of the 1920×1080 frame on a 10000×2400 wall, shared decoders, loops, grouped regions, precomp transform) |
| Context menus | `context-menus.spec.ts` | Asset, clip, PC, region, playlist × {Rename from menu, F2 rename (Escape cancels), Duplicate, Delete + toast Undo}; menu lists shortcuts; right-click selects | 22 / 22 | – |
| Shortcuts | `shortcuts.spec.ts` | Ctrl+K, Ctrl+J, Alt+1…4, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Space (only with the timeline focused), S (not while typing), Delete / Backspace, ?, Ctrl+Shift+P, Escape closes the palette | 14 / 14 | – |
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

## Feedback round 1 (usability walkthrough)

The user's 25 remarks after trying the prototype. Each is now covered by a test that asserts the requested behaviour.

| Area | Change | Tests |
|---|---|---|
| Timecode | All times are `HH:MM:SS:FF`. A timeline uses its own fps, set in Timeline Details (24–60); Asset Details uses the media's fps. Time inputs take timecode or `+N` / `−N` frame nudges. The ruler shows frames when zoomed in. The demo videos burn in a frame timecode. | `media-feedback`, `feedback-core.test.ts`, `uc05` |
| Canvas | <ul><li>Media mode reacts only to content, Regions mode only to regions.</li><li>Drag an object's body to move it; Shift locks the axis.</li><li>Edges and centres snap, with guide lines; ⌘/Ctrl turns snapping off.</li><li>Marquee selection.</li><li>A Space tap plays or pauses; Space+drag pans.</li><li>Live output locks regions only; media edits there go on air at once and undo restores both Preview and Live.</li><li>Empty regions are black.</li><li>Dropping a timeline layer on a region routes it there.</li></ul> | `canvas-feedback`, `canvas-snap.test.ts`, `feedback-shell` |
| Group layout | Members may sit anywhere: vertical stacks or overlaps (projection blending). The group frame is the members' bounding box, so a vertical 3 × Full HD stack is 1920 × 3240. Content spans it, each member shows its part, and overlaps show as hatched "Blend N px" zones. | `feedback-core.test.ts`, `canvas-feedback`, `uc06` |
| Mapping | <ul><li>Node previews keep the resolution's aspect ratio.</li><li>They no longer blink while paused.</li><li>They draw the full layer stack exactly like the Canvas.</li><li>Region Selection shows the region's real content.</li><li>A region can be positioned partly or fully outside the port, with a warning.</li><li>Output resolution is editable (fields and presets).</li><li>Box-select nodes.</li><li>A timeline layer can be dropped on a region node.</li></ul> | `mapping-feedback`, `mapping.test.ts` |
| Browsers and lists | <ul><li>Create, delete and folder actions moved to pane footers (assets, timelines, PCs, displays, regions).</li><li>Playlists appear only in Timelines & Playlists.</li><li>Shift-click selects a range.</li><li>Ctrl/⌘+A selects everything in the focused panel.</li><li>Delete and Duplicate act on mixed selections.</li><li>Add PC / Add display.</li><li>Deleting a folder deletes its contents, after a confirmation, as one undo step.</li><li>Dropping an asset or file on a timeline clip replaces its source.</li></ul> | `media-feedback`, `mapping-feedback`, `feedback-shell` |
| Shell | Pane tabs have a close button; closed panes reopen from Panels & layout. Workspaces can be renamed and deleted, but never the last one; built-ins can be restored. | `feedback-shell` |

## Defects fixed after QA (shared code)

The issues below were found by QA in shared code (`src/core`, `src/ui`, `src/shell`) and fixed by the lead. Each one is now covered by a test that asserts the correct behaviour.

| # | Issue | Fix | Test |
|---|---|---|---|
| I-1 | Duplicate did nothing for any object kind: `structuredClone()` threw on reactive proxies, and the failed commit left a stray undo snapshot | Clone through JSON; copies are named `Intro copy.mov`, `Intro copy 2.mov` | `context-menus` (5 kinds), `core-store.test.ts` |
| I-2 | Inline rename was unreliable: every place showing the object opened an editor, and they stole focus from each other | One editor per rename, in the focused panel when possible; the context menu no longer returns focus to its trigger | `context-menus` (menu + F2 for 5 kinds) |
| I-3 | Background commits landed on the user's undo stack: a finished conversion was undone by Ctrl+Z | `pj.commit(…, { system: true })` applies the change to the document and every history snapshot without adding an undo step | `uc04`, `core-store.test.ts` |
| I-4 | Escape was swallowed by the global Deselect, so menus and the shortcuts overview did not close, and a dropdown's Escape cleared the selection | The shortcut dispatcher leaves Escape to an open menu, dialog or popover and ignores already-handled keys | `context-menus`, `shortcuts`, `uc02` |
| I-5 | Group / Ungroup were listed twice in context menus | One command each (the Canvas ones); the duplicate Mapping commands are hidden | `uc06` |
| I-6 | Grouping a rotated region collapsed it in the Canvas front view | A group takes its members' rotation only when all members share it; group members face the board camera | `uc06`, `canvas.test.ts` |
| I-7 | Clip and cue rename used `window.prompt()`, which Electron does not implement | An in-app text dialog | `context-menus`, Electron smoke |
| I-8 | Test id `region-group` used twice | The Regions & Feeds button is `regions-group-selected` | `uc06` |
| I-9 | New Canvas regions were placed off-screen | Adding a region frames the whole board, after the new region is in the scene | manual check (screenshot) |
| I-10 | The playlist + menu offered timelines and playlists that would loop, then refused them with "A playlist can't contain itself" | The menu lists only what can go in; refusals name the actual cause (direct or nested) | `precomp`, `uc04` |
| I-12 | The copy suffix came after the file extension | See I-1 | `context-menus` |

### Open (by design)

- **I-11 New-folder button moves the selection.** In the PC and Display trees, "New folder" puts the currently selected items into the new folder. This is intentional: it is a quick way to sort devices into a new room. The button tooltip says so ("New folder with the 2 selected"). With nothing selected, it creates an empty folder.

## Run time

The measured environment was a 4-core VM without a GPU, so Chromium renders WebGL in software (SwiftShader). There `bun run e2e` takes about 5 min 36 s with 4 workers for 116 tests. Most of that time is CPU contention: the seeded show plays from boot, so every page decodes video and renders the 3D Canvas in software.

Under heavier machine load, for example several suites running in parallel, single tests can hit their timeouts. The test `mapping-feedback` "box-select" hit one in one run and then passed 4 out of 4 repeats with 4 workers. A machine with a GPU runs the suite considerably faster.

## How to run

```bash
bun install
bunx playwright install chromium   # once
bun test tests/unit                # unit tests (~0.4 s)
bun run typecheck                  # vue-tsc, includes the specs
bun run e2e                        # builds, serves on :4173 (vite preview), runs Playwright with 4 workers
bun run e2e:electron               # desktop smoke test (xvfb + Electron)
bunx playwright test tests/e2e/uc03-assign.spec.ts   # a single spec
E2E_PORT=4199 bun run e2e          # use another port (reuses a preview server already running there)
```

The specs wait on application state (`expect.poll` over `window.__coop`) rather than on fixed delays. Simulated distribution and transcode run 10× faster by default. Vite allows only one preview server per project, so stop any running `vite preview` before `bun run e2e`, or point `E2E_PORT` at it.
