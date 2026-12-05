# COOP prototype: architecture and contributor rules

COOP is a UI prototype of a distributed media server, built for usability testing (diploma thesis, VŠE FIS).
It has **no backend**: devices, distribution and transcoding are simulated. Every launch starts fresh from `src/core/seed.ts`.
The acceptance criteria are the README use cases UC1–UC10 and user flows UF0–UF5.

## Stack
- Bun, Vite, Vue 3 (`<script setup lang="ts">`) and Pinia.
- Tailwind v4, with Figma tokens in `src/style.css` under `@theme`.
- Reka UI, lucide-vue-next, dockview-vue, @vue-flow/core, three and mediabunny.
- Electron as the desktop shell.

`tsconfig` has `erasableSyntaxOnly`, so `enum`, `namespace` and constructor parameter properties are not allowed.

## Commands
```bash
bun run dev          # Vite on :5173 (use `bunx vite --port 51xx` if that port is busy)
bun run typecheck    # vue-tsc
bun test tests/unit  # unit tests (bun:test)
bun run e2e          # Playwright against `vite preview`
bun run desktop      # Electron
```

## Layers
| Path | What lives there |
|---|---|
| `src/core/model.ts` | Data contract: types for the project document and runtime |
| `src/core/seed.ts` | The demo project, which mirrors Figma |
| `src/core/resolve.ts` | Pure functions: durations, clip timing, precomp resolution (`resolveLeaves`), region feeds, region sources (a region's live output used as a clip: `regionLoops`, `wouldLoopRegion`), `resolveSignal` (which regions are LIVE, warnings, which PCs need which assets) |
| `src/core/place.ts` | Pure 2D placement of a leaf inside a region's content frame through its nested frames (precomp clips, region sources): `placeLeaf`. Used by the Canvas engine and Mapping thumbnails |
| `src/core/entities.ts` | Generic find / rename / delete / duplicate, `setFeed`, `setLayerTarget`, `listEntities` |
| `src/core/store/project.ts` | `useProject`: the **undoable** document (`pj.doc`). Holds `liveDoc` and the Preview/Live state |
| `src/core/store/runtime.ts` | `useRuntime`: non-undoable state. PC telemetry, distribution, transcode jobs, transports (`rt.play`), selection, UI routing, toasts |
| `src/core/commands.ts` | Command registry, used by shortcuts, the palette, context menus and assistant chips |
| `src/core/shortcuts.ts` | Global key handling for every command `shortcut` |
| `src/core/clock.ts` | The single rAF clock that advances `rt.play[*]`. `useClockFn()` returns the current time of any source |
| `src/core/media.ts` | Object-URL registry for uploaded files: `registerFile`, `versionUrl`, `assetUrl`, `waveform` |
| `src/core/videoPool.ts` | Pooled `<video>` / `<img>` elements: `acquire(url, slot)`, `sync(el, time, playing, rate)` |
| `src/core/thumbs.ts` | `thumbFor(url)` returns a cached poster-frame data URL |
| `src/core/dnd.ts` | Cross-panel drag and drop: `startDrag`, `readDrop`, `dragging`, `hasFiles` |
| `src/ui/*` | Design-system primitives. Use them; never re-style raw elements when a primitive exists |
| `src/shell/*` | Toolbar, dock, workspaces, Details dispatcher, core commands |
| `src/modules/<x>/*` | Feature modules. Each `index.ts` exports `register()`, which `main.ts` calls at boot |

## Rules every module follows
1. **Mutations.** All document changes go through `pj.commit('Human label', (d) => { … })`. That gives one undo step and makes Preview/Live work automatically. For continuous drags, commit with `{ coalesce: 'some-key' }` so a whole drag is one undo step. Never mutate `pj.doc` outside `commit`. Runtime state (`rt.*`) is mutated directly.
2. **Reading.** Editors read `pj.doc`. Anything that represents *what the outputs show* (Canvas "Live output", LIVE badges, distribution) reads `pj.liveDoc`. When `pj.mode === 'live'` the two are identical.
3. **One code path per action.** Every user-facing action is a command, defined in the module's `register()` with `defineCommands([...])`:
   - Give it a `shortcut` (panel-scoped with `scope: '<panelId>'` when it only makes sense in one panel).
   - Give it `contexts: [kinds]`, so it appears in right-click menus.
   - Give it `pick` when it needs an argument (in the palette and in context submenus, `ctx.args.picked` is an `EntityRef`).
   - Buttons call `runCommand(id, target)`.
   - Generic Rename (F2), Duplicate (⌘D), Delete (⌫), Show Details, Show in Mapping and Show in Canvas already exist in `src/shell/coreCommands.ts`. Do not redefine them.
4. **Right-click everywhere.** Wrap every object row, clip, node and surface in `<EntityMenu :entity="ref">`. Show names with `<InlineName :entity :name>`, so F2 renames inline.
5. **Selection.** Use `rt.select(ref, mode)`: click replaces, Shift adds, ⌘ or Ctrl toggles. Selecting something shows it in the Details panel (`src/shell/details.ts` maps each kind to a module component, which receives an `entityId` prop).
6. **Navigation.** `reveal(ref, { panel, workspace })` from `@/shell/dock` switches workspace, focuses the panel and selects the entity. To scroll or flash the item, watch `rt.revealTick` and `rt.primary`.
7. **Drag and drop.** Use `@/core/dnd`. Asset, playlist and timeline rows drag `{type:'source', source}`. Organisable objects drag `{type:'entities', refs}`. OS file drops (`hasFiles`) mean upload.
8. **Tokens only.** Use colours from `@theme` (`bg-bg`, `bg-surface`, `bg-muted`, `text-fg`, `text-fg-muted`, `accent`, `success`, `warning`, `danger`, `node-region`, `node-group`, `node-timeline`, `node-asset`, `node-cue`, plus `-subtle` variants). Use text sizes `text-sm` (10), `text-md` (12), `text-lg` (14) and the `font-strong` weight. No hex values in components.
9. **Test ids.** Root of each panel: `data-testid="<panel>-pane"`. Rows: `data-testid="<kind>-row-<id>"`. Primary buttons: a descriptive `data-testid`. The QA suite depends on these.
10. **Ponytail rule** (`.agents/rules/ponytail.md`).
    - Write the least code that works. Reuse the libraries above and the primitives in `src/ui`.
    - Add no speculative abstractions.
    - Mark deliberate shortcuts with a `// ponytail:` comment.
    - Give every piece of non-trivial logic one runnable check (`tests/unit/<module>.test.ts`, `bun:test`).
11. **No persistence and no network.** Everything is in memory. Demo media lives in `public/demo/*.webm` (VP9, because test Chromium has no H.264). Seed metadata claims 4K HAP; playback uses the proxies.

## Figma
- File key `xxnEL409hCTLVqtQdZZwD8`. Workspace frames: Timeline `78:1372`, Mapping `78:2286`, Playlist `78:4183`, Setup `137:5430`, Timeline+Assistant `91:3995`, Timeline-Preview `185:6180`, Command palette `90:3777`. Design system page `104:493`.
- Panel components:

  | Panel | Node | Panel | Node |
  |---|---|---|---|
  | Asset Browser | `78:1370` | PC Browser | `78:1360` |
  | Displays | `136:5077` | Regions & Feeds | `136:5361` |
  | Mapping | `78:1365` | Region Selection | `78:1367` |
  | Timeline | `78:1361` | Playlist | `78:1357` |
  | Transcode | `136:4918` | Assistant | `91:3980` |

- Details variants: Clip `78:1359`, Video Asset `78:1371`, PC `78:1366`, Region `78:1364`, Timeline `78:1368`, Cue `52:1330`.
- Panels not listed (Canvas, Timelines & Playlists browser): find them inside the workspace frames with `get_metadata`.
