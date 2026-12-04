// Seed project mirroring the Figma frames (Main Show, Stěna, LED-CTRL offline…).
// Metadata shows the "real" production files (4K HAP…); playback uses small demo
// proxies in /public/demo. ponytail: proxies stand in for HAP/ProRes, which no
// browser decodes – the version's `demoUrl` is what actually plays.
import type {
  Asset, AssetVersion, Clip, Display, Folder, Layer, Mapping, PC, PCRuntime, Playlist, ProjectDoc,
  Region, RegionGroup, Timeline, TranscodeJob, DistributionEntry,
} from './model'
import { identity, vec3 } from './model'

const DAY = 86_400_000
const t0 = Date.now()
const GB = 1024 ** 3, MB = 1024 ** 2

function ver(n: number, fileName: string, o: Partial<AssetVersion> & { demoUrl: string; duration: number }): AssetVersion {
  return {
    n, fileName, width: 3840, height: 2160, fps: 60, codec: 'HAP', container: 'MOV', sizeBytes: GB,
    path: `D:/Assets/Videos/${fileName}`, playable: true, addedAt: t0 - (5 - n) * DAY, ...o,
  }
}

const demo = (f: string) => `./demo/${f}`

const assets: Asset[] = [
  {
    id: 'a_intro', name: 'Intro_Black_Hall.mov', kind: 'video', folderId: 'f_video', currentVersion: 3,
    versions: [1, 2, 3].map((n) => ver(n, n === 3 ? 'Intro_Black_Hall_v3.mov' : `Intro_Black_Hall_v${n}.mov`, {
      demoUrl: demo('intro.webm'), duration: 42, sizeBytes: 2.4 * GB, audioChannels: 2,
    })),
  },
  {
    id: 'a_forest', name: 'Scene_02_Forest.mov', kind: 'video', folderId: 'f_video', currentVersion: 1,
    versions: [ver(1, 'Scene_02_Forest.mov', { demoUrl: demo('forest.webm'), duration: 88, fps: 50, sizeBytes: 1.8 * GB })],
  },
  {
    id: 'a_particles', name: 'Particles_Overlay.mov', kind: 'video', folderId: 'f_video', currentVersion: 1,
    versions: [ver(1, 'Particles_Overlay.mov', { demoUrl: demo('particles.webm'), duration: 45, width: 1920, height: 1080, codec: 'HAP Alpha', sizeBytes: 640 * MB })],
  },
  {
    id: 'a_finale', name: 'Finale_Loop.mov', kind: 'video', folderId: 'f_video', currentVersion: 1,
    versions: [ver(1, 'Finale_Loop.mov', { demoUrl: demo('finale.webm'), duration: 87, sizeBytes: 1.1 * GB })],
  },
  {
    id: 'a_logo', name: 'Logo_Reveal.mov', kind: 'video', folderId: 'f_video', currentVersion: 1,
    versions: [ver(1, 'Logo_Reveal.mov', { demoUrl: demo('logo.webm'), duration: 20, width: 1920, height: 1080, sizeBytes: 380 * MB })],
  },
  {
    id: 'a_ambient', name: 'Ambient_Hall.wav', kind: 'audio', folderId: 'f_audio', currentVersion: 1,
    versions: [ver(1, 'Ambient_Hall.wav', { demoUrl: demo('ambient.webm'), duration: 90, width: 0, height: 0, fps: 0, codec: 'WAV', container: 'WAV', sizeBytes: 48.9 * MB, audioChannels: 2, sampleRate: 48000, path: 'D:/Assets/Audio/Ambient_Hall.wav' })],
  },
  {
    id: 'a_applause', name: 'Applause.wav', kind: 'audio', folderId: 'f_audio', currentVersion: 1,
    versions: [ver(1, 'Applause.wav', { demoUrl: demo('applause.webm'), duration: 12, width: 0, height: 0, fps: 0, codec: 'WAV', container: 'WAV', sizeBytes: 9.2 * MB, audioChannels: 2, sampleRate: 48000, path: 'D:/Assets/Audio/Applause.wav' })],
  },
  {
    id: 'a_logostill', name: 'Logo_Still.png', kind: 'image', folderId: 'f_stills', currentVersion: 1,
    versions: [ver(1, 'Logo_Still.png', { demoUrl: demo('logo-still.png'), duration: 0, fps: 0, codec: 'PNG', container: 'PNG', sizeBytes: 4.1 * MB, path: 'D:/Assets/Stills/Logo_Still.png' })],
  },
  {
    id: 'a_led', name: 'LED_Pattern_A.mp4', kind: 'video', folderId: null, currentVersion: 1,
    versions: [ver(1, 'LED_Pattern_A.mp4', { demoUrl: demo('led.webm'), duration: 30, width: 1920, height: 1080, fps: 30, codec: 'H.264', container: 'MP4', sizeBytes: 320 * MB })],
  },
]

const folders: Folder[] = [
  { id: 'f_video', name: 'Video Assets', scope: 'assets' },
  { id: 'f_audio', name: 'Audio', scope: 'assets' },
  { id: 'f_stills', name: 'Stills', scope: 'assets', collapsed: true },
  { id: 'f_stage', name: 'Stage', scope: 'pcs' },
  { id: 'f_exhibition', name: 'Exhibition Hall', scope: 'pcs' },
  { id: 'f_backup', name: 'Backup', scope: 'pcs', collapsed: true },
  { id: 'f_hallA', name: 'Hall A', scope: 'displays', color: '#A178FF' },
  { id: 'f_lobby', name: 'Lobby', scope: 'displays', color: '#2EC4A6' },
  { id: 'f_hallB', name: 'Hall B', scope: 'displays', color: '#FFE054', collapsed: true },
]

function clip(id: string, layerId: string, name: string, source: Clip['source'], start: number, inn: number, out: number, extra: Partial<Clip> = {}): Clip {
  return { id, layerId, name, source, start, in: inn, out, speed: 1, mode: 'once', transform: identity(), opacity: 1, blend: 'normal', volume: 0.8, ...extra }
}
const A = (id: string) => ({ kind: 'asset' as const, id })

const layers: Layer[] = [
  { id: 'l1', name: 'Main Projection', color: '#548AFF', target: { kind: 'group', id: 'g_stena' }, opacity: 1, volume: 0.8, visible: true, locked: false },
  { id: 'l2', name: 'Overlay', color: '#A178FF', target: { kind: 'group', id: 'g_stena' }, opacity: 0.65, volume: 0, visible: true, locked: false },
  { id: 'l3', name: 'Region 1', color: '#2EC4A6', target: { kind: 'region', id: 'r_1' }, opacity: 1, volume: 0, visible: true, locked: false },
  { id: 'l4', name: 'Region 1 Underlay', color: '#FFE054', target: { kind: 'region', id: 'r_1' }, opacity: 0.65, volume: 0, visible: true, locked: false },
]

const mainShow: Timeline = {
  id: 'tl_main', name: 'Main Show', duration: 300, loop: false, fps: 25, layers,
  clips: [
    clip('c_intro', 'l1', 'Intro – Main', A('a_intro'), 0, 0, 42),
    clip('c_forest', 'l1', 'Scene_02_Forest.mov', A('a_forest'), 42, 0, 71),
    clip('c_logo1', 'l2', 'Logo_Reveal.mov', A('a_logo'), 28, 0, 20, { opacity: 0.8 }),
    clip('c_missing', 'l2', 'Logo_Reveal_old.mov', A('a_deleted'), 158, 0, 40),
    clip('c_particles', 'l3', 'Particles_Overlay.mov', A('a_particles'), 8, 0, 45, { mode: 'loop', out: 95 }),
    clip('c_lobby', 'l3', 'Lobby Loop', { kind: 'playlist', id: 'pl_lobby' }, 146, 0, 140),
    clip('c_finale', 'l4', 'Finale_Loop.mov', A('a_finale'), 43, 0, 87, { out: 87 }),
    clip('c_led', 'l4', 'LED_Pattern_A.mp4', A('a_led'), 138, 0, 30, { mode: 'loop', out: 96 }),
  ],
  cues: [
    { id: 'q_intro', name: 'Doors', time: 0 },
    { id: 'q_finale', name: 'Finale', time: 225, color: '#C42E2E' },
  ],
}

const rehearsal: Timeline = {
  id: 'tl_rehearsal', name: 'Rehearsal', duration: 120, loop: true, fps: 25,
  layers: [{ id: 'lr1', name: 'Main Projection', color: '#548AFF', target: null, opacity: 1, volume: 0.8, visible: true, locked: false }],
  clips: [clip('c_r1', 'lr1', 'Logo_Reveal.mov', A('a_logo'), 0, 0, 20, { layerId: 'lr1' }), clip('c_r2', 'lr1', 'Intro_Black_Hall.mov', A('a_intro'), 20, 0, 42, { layerId: 'lr1' })],
  cues: [],
}

const playlists: Playlist[] = [
  {
    id: 'pl_lobby', name: 'Lobby Loop', loop: true,
    items: [
      { id: 'pi1', source: A('a_intro') }, { id: 'pi2', source: A('a_forest') }, { id: 'pi3', source: A('a_particles') },
      { id: 'pi4', source: A('a_logostill'), hold: 10 }, { id: 'pi5', source: A('a_finale') },
    ],
  },
  { id: 'pl_preshow', name: 'Pre-show', loop: false, items: [{ id: 'pp1', source: A('a_logo') }, { id: 'pp2', source: A('a_intro') }, { id: 'pp3', source: A('a_led'), hold: 68 }] },
]

const out = (id: string, name: string, warped = false, w = 1920, h = 1080) => ({ id, name, width: w, height: h, hz: 60, warped })
const pcs: PC[] = [
  { id: 'pc_hd', name: 'COOP HD', ip: '10.54.18.201', mac: '1D:12:AS:ES:3D', os: 'Windows 11 Pro 23H2', version: '2.4.1 (build 1182)', folderId: 'f_stage', gpu: { model: 'NVIDIA RTX A5000', driver: '552.22', memoryGiB: 24 }, outputs: [out('o_hd_1', 'HDMI 1'), out('o_hd_2', 'HDMI 2', true)] },
  { id: 'pc_hd2', name: 'COOP HD 2', ip: '10.54.18.202', mac: '1D:12:AS:ES:4A', os: 'Windows 11 Pro 23H2', version: '2.4.1 (build 1182)', folderId: 'f_stage', gpu: { model: 'NVIDIA RTX A5000', driver: '552.22', memoryGiB: 24 }, outputs: [out('o_hd2_1', 'HDMI 1'), out('o_hd2_2', 'HDMI 2')] },
  { id: 'pc_led', name: 'LED-CTRL', ip: '10.54.18.220', mac: '3C:7A:8B:01:9F', os: 'Ubuntu 22.04 LTS', version: '2.4.0 (build 1160)', folderId: 'f_stage', gpu: { model: 'NVIDIA T1000', driver: '535.183', memoryGiB: 8 }, outputs: [out('o_led_1', 'HDMI 1')] },
  { id: 'pc_imp', name: 'IMPERATOR', ip: '10.0.1.76', mac: '9E:42:11:C0:7B', os: 'Windows 10 IoT', version: '2.3.8 (build 1094)', folderId: 'f_exhibition', gpu: { model: 'NVIDIA RTX 4000 Ada', driver: '551.86', memoryGiB: 20 }, outputs: [out('o_imp_1', 'DP 1'), out('o_imp_2', 'DP 2')] },
  { id: 'pc_bak', name: 'BACKUP-01', ip: '10.54.18.230', mac: '9E:42:11:C0:88', os: 'Windows 11 Pro 23H2', version: '2.4.1 (build 1182)', folderId: 'f_backup', gpu: { model: 'NVIDIA RTX A2000', driver: '552.22', memoryGiB: 12 }, outputs: [out('o_bak_1', 'HDMI 1')] },
  { id: 'pc_srv', name: 'MEDIA-SRV-01', ip: '10.54.18.210', mac: '5A:00:2B:7C:11', os: 'Windows Server 2022', version: '2.4.1 (build 1182)', folderId: null, gpu: { model: 'NVIDIA RTX 6000 Ada', driver: '552.22', memoryGiB: 48 }, outputs: [out('o_srv_1', 'DP 1', false, 3840, 1080)] },
]

const P = (x: number, y: number, z: number, ry = 0) => ({ pos: vec3(x, y, z), rot: vec3(0, ry, 0), scale: vec3(1, 1, 1) })
const displays: Display[] = [
  { id: 'd_p1', name: 'Projector 01', kind: 'projector', folderId: 'f_hallA', width: 1920, height: 1080, pcId: 'pc_hd', outputId: 'o_hd_1', pose: P(-1.92, 2.6, 5) },
  { id: 'd_p2', name: 'Projector 02', kind: 'projector', folderId: 'f_hallA', width: 1920, height: 1080, pcId: 'pc_hd', outputId: 'o_hd_2', pose: P(0, 2.6, 5) },
  { id: 'd_p3', name: 'Projector 03', kind: 'projector', folderId: 'f_hallA', width: 1920, height: 1080, pcId: 'pc_hd2', outputId: 'o_hd2_1', pose: P(1.92, 2.6, 5) },
  { id: 'd_led', name: 'LED Wall', kind: 'led', folderId: 'f_hallA', width: 3840, height: 1080, pcId: 'pc_srv', outputId: 'o_srv_1', pose: P(0, 3.4, -0.2) },
  { id: 'd_tv1', name: 'TV 01', kind: 'tv', folderId: 'f_lobby', width: 1920, height: 1080, pcId: 'pc_hd2', outputId: 'o_hd2_2', pose: P(-4.5, 1.6, 2.5, Math.PI / 2) },
  { id: 'd_tv2', name: 'TV 02', kind: 'tv', folderId: 'f_lobby', width: 1920, height: 1080, pcId: 'pc_led', outputId: 'o_led_1', pose: P(4.5, 1.6, 2.5, -Math.PI / 2) },
  { id: 'd_k1', name: 'Kiosk 01', kind: 'tv', folderId: 'f_hallB', width: 1920, height: 1080, pcId: 'pc_imp', outputId: 'o_imp_1', pose: P(-3, 1.4, 9) },
  { id: 'd_k2', name: 'Kiosk 02', kind: 'tv', folderId: 'f_hallB', width: 1920, height: 1080, pcId: 'pc_bak', outputId: 'o_bak_1', pose: P(0, 1.4, 9) },
  { id: 'd_p4', name: 'Projector 04', kind: 'projector', folderId: 'f_hallB', width: 1920, height: 1080, pcId: 'pc_imp', outputId: 'o_imp_2', pose: P(3, 2.6, 9) },
]

const regions: Region[] = [
  { id: 'r_left', name: 'Region Left', width: 1920, height: 1080, groupId: 'g_stena', feed: null, scaling: 'fill', pose: P(-1.92, 0, 0) },
  { id: 'r_center', name: 'Region Center', width: 1920, height: 1080, groupId: 'g_stena', feed: null, scaling: 'fill', pose: P(0, 0, 0) },
  { id: 'r_right', name: 'Region Right', width: 1920, height: 1080, groupId: 'g_stena', feed: null, scaling: 'fill', pose: P(1.92, 0, 0) },
  { id: 'r_1', name: 'Region 1', width: 1920, height: 1080, groupId: null, feed: null, scaling: 'fit', pose: P(-4.5, 1.6, 2.5, Math.PI / 2) },
  { id: 'r_tv', name: 'TV', width: 1920, height: 1080, groupId: null, feed: { kind: 'playlist', id: 'pl_lobby' }, scaling: 'fit', pose: P(4.5, 1.6, 2.5, -Math.PI / 2) },
]
const groups: RegionGroup[] = [
  { id: 'g_stena', name: 'Stěna', regionIds: ['r_left', 'r_center', 'r_right'], feed: null, scaling: 'fill', pose: P(0, 1.6, 0) },
]

const full = { x: 0, y: 0, w: 1, h: 1 }
const mappings: Mapping[] = [
  { id: 'm1', pcId: 'pc_hd', outputId: 'o_hd_1', regionId: 'r_left', crop: full },
  { id: 'm2', pcId: 'pc_hd', outputId: 'o_hd_2', regionId: 'r_center', crop: full },
  { id: 'm3', pcId: 'pc_hd2', outputId: 'o_hd2_1', regionId: 'r_right', crop: full },
  { id: 'm4', pcId: 'pc_hd2', outputId: 'o_hd2_2', regionId: 'r_1', crop: full },
  { id: 'm5', pcId: 'pc_led', outputId: 'o_led_1', regionId: 'r_tv', crop: full },
]

export function seedProject(): ProjectDoc {
  return structuredClone({
    name: 'Main Show',
    assets, folders, timelines: [mainShow, rehearsal], playlists, pcs, displays, regions, groups, mappings,
    graph: {
      positions: {
        'pc:pc_hd2': { x: 40, y: 20 }, 'pc:pc_hd': { x: 40, y: 290 }, 'pc:pc_led': { x: 40, y: 560 },
        'pc:pc_srv': { x: 40, y: 720 }, 'pc:pc_imp': { x: 40, y: 880 }, 'pc:pc_bak': { x: 40, y: 1100 },
        'region:r_1': { x: 430, y: 40 }, 'group:g_stena': { x: 420, y: 300 }, 'region:r_tv': { x: 430, y: 560 },
      },
    },
    transcode: { preset: 'HAP Q · 25 fps', watchFolder: true, watchPath: '\\\\nas\\incoming\\main-show', replacePrevious: true },
  })
}

// ---------- runtime seed ----------
const hist = (base: number, jitter: number) => Array.from({ length: 60 }, (_, i) => Math.max(0, base + Math.sin(i / 3) * jitter + (Math.random() - 0.5) * jitter))
function pcrt(status: PCRuntime['status'], gpu: number, temp: number, mem: number, extra: Partial<PCRuntime> = {}): PCRuntime {
  return {
    status, lastSeen: Date.now(), metrics: { gpu, memGiB: mem, temp, enc: 0, dec: Math.round(gpu / 15) },
    history: { gpu: hist(gpu, 8), mem: hist(mem, 0.4), temp: hist(temp, 2) }, ...extra,
  }
}
export function seedRuntimePCs(): Record<string, PCRuntime> {
  return {
    pc_hd: pcrt('online', 34, 61, 9.8),
    pc_hd2: pcrt('online', 12, 55, 4.1),
    pc_led: pcrt('offline', 0, 0, 0, { lastSeen: Date.now() - 12 * 60_000, reason: 'No heartbeat for 12 min (network unreachable)' }),
    pc_imp: pcrt('warning', 87, 84, 15.2, { reason: 'High GPU temperature', showRunning: true }),
    pc_bak: pcrt('offline', 0, 0, 0, { lastSeen: Date.now() - 3 * 3600_000, reason: 'Powered off' }),
    pc_srv: pcrt('online', 3, 48, 6.3),
  }
}

/** assetId → pcId → distribution entry. PCs that don't need an asset have no entry. */
export function seedDistribution(): Record<string, Record<string, DistributionEntry>> {
  const all = ['pc_hd', 'pc_hd2', 'pc_srv', 'pc_led']
  const d: Record<string, Record<string, DistributionEntry>> = {}
  for (const a of assets) {
    d[a.id] = {}
    for (const pc of all) d[a.id][pc] = { state: 'synced', progress: 1 }
  }
  d.a_applause.pc_led = { state: 'missing', progress: 0, pendingWhenOnline: false }
  d.a_forest.pc_hd2 = { state: 'distributing', progress: 0.4 }
  return d
}

export function seedTranscodeJobs(): TranscodeJob[] {
  const v = (fileName: string, o: Partial<AssetVersion>): AssetVersion => ({
    n: 1, fileName, width: 3840, height: 2160, fps: 25, codec: 'HAP Q', container: 'MOV', sizeBytes: 2 * GB,
    path: `\\\\nas\\incoming\\main-show\\${fileName}`, playable: true, addedAt: Date.now(), duration: 64, ...o,
  })
  return [
    { id: 'tj_ocean', assetId: null, fileName: 'Scene_03_Ocean.mov', from: 'ProRes 4444', to: 'HAP Q · source resolution', progress: 0.42, state: 'running', etaSec: 120,
      pending: { name: 'Scene_03_Ocean.mov', kind: 'video', folderId: 'f_video', version: v('Scene_03_Ocean.mov', { demoUrl: './demo/ocean.webm', duration: 64 }) } },
    { id: 'tj_credits', assetId: null, fileName: 'Credits_v4.mov', from: 'H.264', to: 'HAP · 1920×1080', progress: 0, state: 'queued', etaSec: 95,
      pending: { name: 'Credits_v4.mov', kind: 'video', folderId: 'f_video', version: v('Credits_v4.mov', { demoUrl: './demo/logo.webm', duration: 20, width: 1920, height: 1080, codec: 'HAP' }) } },
    { id: 'tj_ambient', assetId: 'a_ambient', fileName: 'Ambient_Hall_v2.wav', from: 'WAV 96 kHz', to: 'WAV 48 kHz', progress: 0, state: 'queued', etaSec: 20,
      pending: { name: 'Ambient_Hall.wav', kind: 'audio', folderId: 'f_audio', replacesAssetId: 'a_ambient', version: v('Ambient_Hall_v2.wav', { demoUrl: './demo/ambient.webm', duration: 90, width: 0, height: 0, fps: 0, codec: 'WAV', container: 'WAV', sizeBytes: 49 * MB, audioChannels: 2, sampleRate: 48000 }) } },
  ]
}
