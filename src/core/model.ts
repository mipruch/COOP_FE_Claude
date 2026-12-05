// COOP project document — the single, serialisable source of truth.
// Everything the user edits lives in `ProjectDoc`; runtime-only state (device
// telemetry, playback, jobs, chat) lives in the runtime store. References are by
// id, so a clip/playlist item never copies an asset (thesis ch. 6.2).

export type Id = string

export type Vec3 = { x: number; y: number; z: number }
export type Transform = { pos: Vec3; rot: Vec3; scale: Vec3 }
export type Rect = { x: number; y: number; w: number; h: number } // normalised 0..1

export type AssetKind = 'video' | 'audio' | 'image'
export type SourceKind = 'asset' | 'playlist' | 'timeline' | 'region'
/**
 * Anything that can be played: a media asset, a precomposed playlist/timeline, or a region's live output
 * (what the region shows right now, e.g. a 1920×1080 "Presentation" placed twice on a wall – a live precomp).
 */
export type SourceRef = { kind: SourceKind; id: Id }
/** What a timeline layer / playlist / feed is addressed to (never a PC – ch. 6.2). */
export type TargetRef = { kind: 'region' | 'group'; id: Id } | null

export interface AssetVersion {
  n: number
  fileName: string
  /** key into the media registry (uploaded File) */
  blobId?: Id
  /** URL of bundled demo media (seed) */
  demoUrl?: string
  duration: number // seconds (images: 0 → use hold)
  width: number
  height: number
  fps: number
  codec: string
  container: string
  sizeBytes: number
  path: string
  audioChannels?: number
  sampleRate?: number
  /** false while the codec can't be played (HAP/ProRes) until transcoded */
  playable: boolean
  addedAt: number
}

export interface Asset {
  id: Id
  name: string
  kind: AssetKind
  folderId: Id | null
  versions: AssetVersion[]
  currentVersion: number // AssetVersion.n
}

export interface Folder {
  id: Id
  name: string
  scope: 'assets' | 'pcs' | 'displays'
  color?: string
  collapsed?: boolean
}

export type PlaybackMode = 'once' | 'pingpong' | 'loop'
export type BlendMode = 'normal' | 'add' | 'screen' | 'multiply'

export interface Clip {
  id: Id
  layerId: Id
  name: string
  source: SourceRef
  /** position on the parent timeline, seconds */
  start: number
  /** source in/out, seconds of source time */
  in: number
  out: number
  speed: number
  mode: PlaybackMode
  transform: Transform
  opacity: number // 0..1
  blend: BlendMode
  volume: number // 0..1
}

export interface Layer {
  id: Id
  name: string
  color: string
  target: TargetRef
  opacity: number
  volume: number
  visible: boolean
  locked: boolean
}

/** what happens when the playhead reaches a cue (absent = plain marker) */
export type CueAction = 'none' | 'jump' | 'stop' | 'pause'
export interface Cue {
  id: Id
  name: string
  time: number
  color?: string
  action?: CueAction
  /** target time for `action: 'jump'` */
  jumpTo?: number
}

export interface Timeline {
  id: Id
  name: string
  duration: number // seconds (visible length of the timeline)
  layers: Layer[] // index 0 = top row
  clips: Clip[]
  cues: Cue[]
  loop: boolean
  /** frame rate for timecodes, snapping and frame steps */
  fps: number
}

export type Scaling = 'fit' | 'fill' | 'stretch' | 'original'

export interface PlaylistItem {
  id: Id
  source: SourceRef
  /** still images / override duration, seconds */
  hold?: number
}

export interface Playlist {
  id: Id
  name: string
  items: PlaylistItem[]
  loop: boolean
  // ponytail: no `target` here – a playlist is shown on screen by being a Region/Group
  // `feed` (or a clip on a layer). Single source of truth; Playlist pane edits region.feed.
}

export interface PCOutput {
  id: Id
  name: string // HDMI 1
  width: number
  height: number
  hz: number
  warped: boolean
}

export interface PC {
  id: Id
  name: string
  ip: string
  mac: string
  os: string
  version: string
  folderId: Id | null
  gpu: { model: string; driver: string; memoryGiB: number }
  outputs: PCOutput[]
}

export type DisplayKind = 'projector' | 'tv' | 'led'
export interface Display {
  id: Id
  name: string
  kind: DisplayKind
  folderId: Id | null // room
  width: number
  height: number
  pcId: Id | null
  outputId: Id | null
  /** physical placement in the 3D room (metres) */
  pose: Transform
}

export interface Region {
  id: Id
  name: string
  width: number // px
  height: number
  groupId: Id | null
  /** direct feed (asset / playlist / timeline) – exclusive with layer targeting */
  feed: SourceRef | null
  scaling: Scaling
  /** placement of the surface in the 3D canvas (metres; group-relative if grouped) */
  pose: Transform
}

export interface RegionGroup {
  id: Id
  name: string
  regionIds: Id[] // members; content spans their bounding box (resolve.groupFrame), positions come from their poses
  feed: SourceRef | null
  scaling: Scaling
  pose: Transform
}

export interface Mapping {
  id: Id
  pcId: Id
  outputId: Id
  regionId: Id
  /** which part of the output frame shows the region (Region Selection pane) */
  crop: Rect
}

export interface GraphLayout {
  /** node id → position in the mapping graph */
  positions: Record<string, { x: number; y: number }>
}

export interface TranscodePrefs {
  preset: string
  watchFolder: boolean
  watchPath: string
  replacePrevious: boolean
}

export interface ProjectDoc {
  name: string
  assets: Asset[]
  folders: Folder[]
  timelines: Timeline[]
  playlists: Playlist[]
  pcs: PC[]
  displays: Display[]
  regions: Region[]
  groups: RegionGroup[]
  mappings: Mapping[]
  graph: GraphLayout
  transcode: TranscodePrefs
}

// ---------- runtime-only (not undoable, not part of Preview/Live) ----------

export type PCStatus = 'online' | 'warning' | 'offline' | 'booting'
export interface PCRuntime {
  status: PCStatus
  /** human readable reason for warning/offline, e.g. "High GPU temperature" */
  reason?: string
  lastSeen: number // epoch ms
  showRunning?: boolean
  metrics: { gpu: number; memGiB: number; temp: number; enc: number; dec: number }
  history: { gpu: number[]; mem: number[]; temp: number[] } // last 60 samples
  identifyUntil?: number
}

export type DistributionState = 'synced' | 'distributing' | 'missing' | 'queued'
export interface DistributionEntry {
  state: DistributionState
  progress: number // 0..1
  /** waiting for the PC to come back online */
  pendingWhenOnline?: boolean
}

export interface TranscodeJob {
  id: Id
  /** existing asset being re-encoded, or null when the asset appears on completion */
  assetId: Id | null
  /** what to add when done: a new asset, or a new version of `replacesAssetId` */
  pending?: { name: string; kind: AssetKind; folderId: Id | null; version: AssetVersion; replacesAssetId?: Id }
  fileName: string
  from: string
  to: string
  progress: number
  state: 'running' | 'queued' | 'done' | 'failed'
  etaSec: number
}

export interface PlayState {
  playing: boolean
  time: number // seconds
  /** playlists: current item index */
  index?: number
  rate: number
}

export type EntityKind =
  | 'asset' | 'folder' | 'timeline' | 'playlist' | 'playlistItem' | 'clip' | 'layer' | 'cue'
  | 'pc' | 'output' | 'display' | 'region' | 'group' | 'mapping'
export type EntityRef = { kind: EntityKind; id: Id; parentId?: Id }

export type WorkspaceId = 'timeline' | 'mapping' | 'playlist' | 'setup' | `custom-${string}`

export const SOURCE_COLORS: Record<SourceKind, string> = {
  asset: 'var(--color-surface)',
  playlist: 'var(--color-accent)',
  timeline: 'var(--color-node-timeline)',
  region: 'var(--color-node-region)',
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z })
export const identity = (): Transform => ({ pos: vec3(), rot: vec3(), scale: vec3(1, 1, 1) })
export const uid = (prefix = 'id') => `${prefix}_${Math.random().toString(36).slice(2, 9)}`
