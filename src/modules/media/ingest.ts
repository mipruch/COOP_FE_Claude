// UC1 / UF1 + UF2: upload → real metadata (mediabunny) → transcode if needed → asset → distribution.
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny'
import { reactive } from 'vue'
import type { AssetKind, AssetVersion, Id, TranscodeJob } from '@/core/model'
import { uid } from '@/core/model'
import { byId, currentVersion, fmtTC } from '@/core/resolve'
import { blobEntry, registerFile } from '@/core/media'
import { thumbFor } from '@/core/thumbs'
import { useProject } from '@/core/store/project'
import { useRuntime } from '@/core/store/runtime'
import { choose } from '@/ui/dialog'
import { ensurePanel, reveal } from '@/shell/dock'
import { distribute } from './distribution'
import { addVersion, affectedClips, affectedItems, findPrevious, switchVersion, type RippleMode } from './replace'

type Meta = Omit<AssetVersion, 'n' | 'fileName' | 'path' | 'addedAt' | 'sizeBytes' | 'blobId' | 'demoUrl'> & { kind: AssetKind }

const IMG = /\.(png|jpe?g|webp|gif|bmp|avif)$/i
const MEDIA = /\.(mov|mp4|m4v|mxf|webm|mkv|avi|wav|mp3|aac|m4a|flac|ogg|oga|opus|aiff?)$/i
export const ACCEPT = 'video/*,audio/*,image/*,.mov,.mxf,.mkv'
const ext = (name: string) => (name.match(/\.([^.]+)$/)?.[1] ?? '').toUpperCase()

/** what kind of file this is, or null when we can't take it */
export function fileKind(f: { name: string; type: string }): 'image' | 'media' | null {
  if (f.type.startsWith('image/') || IMG.test(f.name)) return 'image'
  if (f.type.startsWith('video/') || f.type.startsWith('audio/') || MEDIA.test(f.name)) return 'media'
  return null
}

const CODEC: Record<string, string> = {
  avc: 'H.264', hevc: 'H.265', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', prores: 'ProRes', aac: 'AAC', opus: 'Opus', mp3: 'MP3',
  vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3',
}
const codecLabel = (c: string | null, fileName: string) =>
  c ? CODEC[c] ?? (c.startsWith('pcm') ? 'PCM' : c.toUpperCase())
  // ponytail: mediabunny doesn't know HAP/DNxHD; guess from the file name instead of sniffing the fourcc
    : /hap/i.test(fileName) ? 'HAP' : /dnx/i.test(fileName) ? 'DNxHD' : 'Unknown codec'

async function probeMedia(file: File): Promise<Meta> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const v = await input.getPrimaryVideoTrack()
    const a = await input.getPrimaryAudioTrack()
    if (!v && !a) throw new Error('no tracks')
    const duration = await input.computeDuration()
    if (v) {
      const fps = (await v.computePacketStats(60).catch(() => null))?.averagePacketRate ?? 0
      return {
        kind: 'video', duration, width: v.displayWidth, height: v.displayHeight, fps: Math.round(fps * 100) / 100,
        codec: codecLabel(v.codec, file.name), container: ext(file.name), audioChannels: a?.numberOfChannels, sampleRate: a?.sampleRate,
        playable: !!v.codec && v.codec !== 'prores' && (await v.canDecode().catch(() => false)),
      }
    }
    return {
      kind: 'audio', duration, width: 0, height: 0, fps: 0, codec: codecLabel(a!.codec, file.name), container: ext(file.name),
      audioChannels: a!.numberOfChannels, sampleRate: a!.sampleRate, playable: !!a!.codec && (await a!.canDecode().catch(() => false)),
    }
  } finally { input.dispose() }
}

/** fallback when mediabunny can't parse the container: ask the browser itself */
function probeElement(url: string, fileName: string, audio: boolean): Promise<Meta> {
  return new Promise((resolve) => {
    const el = document.createElement(audio ? 'audio' : 'video')
    const done = (m: Meta) => { el.removeAttribute('src'); el.load(); resolve(m) }
    el.preload = 'metadata'
    el.onloadedmetadata = () => {
      const w = (el as HTMLVideoElement).videoWidth || 0
      done({ kind: w ? 'video' : 'audio', duration: Number.isFinite(el.duration) ? el.duration : 0, width: w, height: (el as HTMLVideoElement).videoHeight || 0, fps: 0, codec: codecLabel(null, fileName).replace('Unknown codec', 'Unknown'), container: ext(fileName), playable: true })
    }
    el.onerror = () => done({ kind: audio ? 'audio' : 'video', duration: 0, width: 0, height: 0, fps: 0, codec: codecLabel(null, fileName), container: ext(fileName), playable: false })
    el.src = url
  })
}

function probeImage(url: string, fileName: string): Promise<Meta> {
  return new Promise((resolve) => {
    const img = new Image()
    const m = (w: number, h: number): Meta => ({ kind: 'image', duration: 0, width: w, height: h, fps: 0, codec: ext(fileName), container: ext(fileName), playable: w > 0 })
    img.onload = () => resolve(m(img.naturalWidth, img.naturalHeight))
    img.onerror = () => resolve(m(0, 0))
    img.src = url
  })
}

/** register the file and read its real metadata */
export async function probe(file: File): Promise<{ meta: Meta; version: Omit<AssetVersion, 'n'> } | null> {
  const k = fileKind(file)
  if (!k) return null
  const blobId = registerFile(file)
  const url = blobEntry(blobId)!.url
  const meta = k === 'image' ? await probeImage(url, file.name)
    : await probeMedia(file).catch(() => probeElement(url, file.name, file.type.startsWith('audio/')))
  if (meta.playable && meta.kind !== 'audio') thumbFor(url)
  const { kind: _k, ...rest } = meta
  return { meta, version: { ...rest, fileName: file.name, blobId, sizeBytes: file.size, path: `D:/Assets/Uploads/${file.name}`, addedAt: Date.now() } }
}

function reject(name: string) {
  useRuntime().toast({ kind: 'error', title: `Can't upload “${name}”`, body: 'Only video, audio and image files can be added (e.g. MOV, MP4, MXF, WebM, WAV, MP3, PNG, JPG).' })
}

// ---------- transcode queue ----------

/** per-job outcome line shown in the Transcode pane ("Added to Video Assets", "Cancelled"…) */
export const jobNotes = reactive(new Map<Id, string>())
/** UF2 decision taken at upload time, applied when the transcoded version lands */
const jobModes = new Map<Id, RippleMode>()

function enqueue(name: string, meta: Meta, version: Omit<AssetVersion, 'n'>, folderId: Id | null, replacesAssetId?: Id, mode?: RippleMode) {
  const pj = useProject()
  const rt = useRuntime()
  const to = pj.doc.transcode.preset
  const job: TranscodeJob = {
    id: uid('tj'), assetId: replacesAssetId ?? null, fileName: version.fileName, from: meta.codec, to, progress: 0, state: 'queued',
    etaSec: Math.max(6, Math.round(version.sizeBytes / (80 * 1024 ** 2))),
    pending: { name, kind: meta.kind, folderId, version: { ...version, n: 0 }, replacesAssetId },
  }
  rt.transcode.push(job)
  if (mode) jobModes.set(job.id, mode)
  rt.toast({
    kind: 'info', title: `Converting ${version.fileName}`,
    body: `${meta.codec} can't be played directly, so it is being converted to ${to}. ${replacesAssetId ? 'The new version is used' : 'It appears in the library'} when done.`,
    action: { label: 'Show queue', run: () => ensurePanel('transcode') },
  })
}

// ponytail: nothing is really transcoded. If the browser still can't play the original, the
// finished version plays a bundled demo proxy picked by name (ceiling: picture ≠ the file).
const PROXIES: [string, number][] = [['intro', 42], ['forest', 88], ['particles', 45], ['finale', 87], ['logo', 20], ['led', 30], ['ocean', 64]]
function proxyFor(name: string, kind: AssetKind): [string, number] {
  if (kind === 'audio') return ['./demo/ambient.webm', 90]
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const [f, d] = PROXIES[h % PROXIES.length]
  return [`./demo/${f}.webm`, d]
}

export async function finishJob(j: TranscodeJob) {
  const pj = useProject()
  const rt = useRuntime()
  const p = j.pending
  if (!p) { jobNotes.set(j.id, 'Done'); return }
  const version: AssetVersion = { ...p.version, playable: true }
  if (version.blobId) {
    // an uploaded original only lands here because the browser couldn't play it
    version.codec = j.to.split(' · ')[0]
    version.container = 'MOV'
    delete version.blobId
    const [url, d] = proxyFor(p.name, p.kind)
    version.demoUrl = url
    if (!version.duration) version.duration = d // couldn't even read the original's length
    if (!version.width && p.kind === 'video') Object.assign(version, { width: 1920, height: 1080, fps: version.fps || 25 })
  }
  const prev = p.replacesAssetId ? byId(pj.doc.assets, p.replacesAssetId) : undefined
  if (prev) {
    const oldDur = currentVersion(prev)?.duration ?? 0
    const mode = jobModes.get(j.id) ?? (await askRipple(prev.id, oldDur, version.duration))
    if (!mode) { j.state = 'failed'; jobNotes.set(j.id, 'Not applied – the version change was cancelled'); return }
    let n = 0
    pj.commit(`New version of ${prev.name}`, (d) => { n = addVersion(d, prev.id, version, mode) }, { system: true })
    jobNotes.set(j.id, `Replaced v${n - 1} with v${n}${Math.abs(oldDur - version.duration) < 0.01 ? ' (same duration)' : mode === 'shift' ? ' · following clips shifted' : ' · positions kept'}`)
    distribute(prev.id)
    rt.toast({ kind: 'success', title: `${prev.name} is now v${n}`, body: previewHint(), action: { label: 'Show', run: () => reveal({ kind: 'asset', id: prev.id }) } })
    return
  }
  const id = uid('a')
  pj.commit(`Add ${p.name}`, (d) => d.assets.push({ id, name: p.name, kind: p.kind, folderId: p.folderId, versions: [{ ...version, n: 1 }], currentVersion: 1 }), { system: true })
  j.assetId = id
  jobNotes.set(j.id, `Added to ${byId(pj.doc.folders, p.folderId)?.name ?? 'the library'}`)
  const pcs = distribute(id)
  rt.toast({ kind: 'success', title: `${p.name} is ready`, body: `Converted to ${j.to}. Copying to ${pcs.length} PC${pcs.length === 1 ? '' : 's'}.`, action: { label: 'Show', run: () => reveal({ kind: 'asset', id }) } })
}

const previewHint = () => (useProject().mode === 'preview' ? 'Prepared in Preview – check it in the Canvas, then Take to Live.' : 'The outputs already use the new version.')

// ---------- upload ----------

/** add files to the library. Returns the ids of assets that are ready now (not those being converted). */
export async function uploadFiles(files: File[], opts: { folderId?: Id | null; watchFolder?: boolean } = {}): Promise<Id[]> {
  const pj = useProject()
  const rt = useRuntime()
  const ready: Id[] = []
  let pcCount = 0
  for (const file of files) {
    if (!fileKind(file)) { reject(file.name); continue }
    // watch folder + "Replace previous version": Intro_Black_Hall_v4.mov becomes v4 of Intro_Black_Hall.mov (UF2)
    const prev = opts.watchFolder && pj.doc.transcode.replacePrevious ? findPrevious(pj.doc.assets, file.name) : undefined
    if (prev) { await replaceAsset(prev.id, file); continue }
    const r = await probe(file)
    if (!r) { reject(file.name); continue }
    const folderId = opts.folderId ?? null
    const version = opts.watchFolder ? { ...r.version, path: `${pj.doc.transcode.watchPath}\\${file.name}` } : r.version
    if (!r.meta.playable) { enqueue(file.name, r.meta, version, folderId); continue }
    const id = uid('a')
    pj.commit(`Upload ${file.name}`, (d) => d.assets.push({ id, name: file.name, kind: r.meta.kind, folderId, versions: [{ ...version, n: 1 }], currentVersion: 1 }))
    pcCount = Math.max(pcCount, distribute(id).length)
    ready.push(id)
  }
  if (ready.length) {
    const name = byId(pj.doc.assets, ready[0])?.name
    rt.toast({
      kind: 'success', title: ready.length === 1 ? `Uploaded ${name}` : `Uploaded ${ready.length} files`,
      body: `Copying to ${pcCount} PC${pcCount === 1 ? '' : 's'} – see the badge in the Asset Browser.`,
      action: { label: 'Show', run: () => reveal({ kind: 'asset', id: ready[ready.length - 1] }) },
    })
  }
  return ready
}

/** transient file picker (works whether or not the Asset Browser is open) */
export function pickFiles(multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple, accept: ACCEPT })
    input.addEventListener('change', () => resolve([...(input.files ?? [])]), { once: true })
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })
}

// ---------- UF2: new version ----------

/** ask how to handle a different duration. null = cancelled. Same length → 'shift' (nothing moves). */
export async function askRipple(assetId: Id, oldDur: number, newDur: number): Promise<RippleMode | null> {
  const pj = useProject()
  const a = byId(pj.doc.assets, assetId)
  if (!a || a.kind === 'image' || Math.abs(oldDur - newDur) < 0.01) return 'shift'
  const clips = affectedClips(pj.doc, assetId, oldDur, newDur)
  const items = affectedItems(pj.doc, assetId)
  if (!clips.length && !items.length) return 'shift'
  const delta = newDur - oldDur
  const fps = currentVersion(a)?.fps || 25 // the media's own frame rate
  const d = `${delta > 0 ? '+' : '−'}${fmtTC(Math.abs(delta), fps)}`
  const c = await choose({
    title: `The new version is ${delta > 0 ? 'longer' : 'shorter'} (${d})`,
    body: `${a.name} was ${fmtTC(oldDur, fps)}, the new file is ${fmtTC(newDur, fps)}. ${clips.length ? `${clips.length} clip${clips.length > 1 ? 's play' : ' plays'} it to the end:` : 'It is used here:'}`,
    list: [
      ...clips.map((x) => `${x.timelineName} · ${x.clip.name} (at ${fmtTC(x.clip.start, byId(pj.doc.timelines, x.timelineId)?.fps)})`),
      ...items.map((x) => `${x.playlist.name} · playlist item (follows the new length)`),
    ],
    tone: 'warning', testid: 'replace-version',
    choices: [
      { id: 'shift', label: 'Shift following clips', description: `Later clips on the same layer move by ${d}, so nothing overlaps and no gap appears.` },
      { id: 'keep', label: 'Keep positions (trim/extend)', description: 'Other clips stay where they are. The clip is shortened, or lengthened up to the next clip.' },
      { id: 'cancel', label: 'Cancel' },
    ],
  })
  return c === 'shift' || c === 'keep' ? c : null
}

/** "Replace with new version…": the file becomes version n+1 of the asset */
export async function replaceAsset(assetId: Id, file: File) {
  const pj = useProject()
  const rt = useRuntime()
  const a = byId(pj.doc.assets, assetId)
  if (!a) return
  const r = await probe(file)
  if (!r) return reject(file.name)
  const oldDur = currentVersion(a)?.duration ?? 0
  const mode = await askRipple(assetId, oldDur, r.version.duration)
  if (!mode) return rt.toast({ kind: 'info', title: 'Version not replaced', timeout: 2500 })
  if (!r.meta.playable) return enqueue(a.name, r.meta, r.version, a.folderId, assetId, mode)
  const key = () => new Map(pj.doc.timelines.flatMap((t) => t.clips.map((c) => [c.id, `${c.start}:${c.out}`])))
  const before = key()
  let n = 0
  pj.commit(`Replace ${a.name} with a new version`, (d) => { n = addVersion(d, assetId, r.version, mode) })
  const moved = [...key()].filter(([id, k]) => before.get(id) !== k).length
  distribute(assetId)
  rt.toast({
    kind: 'success', title: `${a.name} is now v${n}`,
    body: `${moved ? `${moved} clip${moved > 1 ? 's' : ''} adjusted. ` : ''}${previewHint()}`,
    action: { label: 'Undo', run: () => pj.undo() },
  })
}

/** version dropdown / revert: switch to an existing version (asks about clip timing if lengths differ) */
export async function setVersion(assetId: Id, n: number) {
  const pj = useProject()
  const a = byId(pj.doc.assets, assetId)
  const v = a?.versions.find((x) => x.n === n)
  if (!a || !v || n === a.currentVersion) return
  const oldDur = currentVersion(a)?.duration ?? 0
  const mode = await askRipple(assetId, oldDur, v.duration)
  if (!mode) return
  pj.commit(`${a.name}: use v${n}`, (d) => switchVersion(d, assetId, n, mode, oldDur))
  // ponytail: older versions are assumed to still be on the PCs, so a revert copies nothing
  useRuntime().toast({ kind: 'success', title: `${a.name} now uses v${n}`, body: previewHint(), action: { label: 'Undo', run: () => pj.undo() } })
}
