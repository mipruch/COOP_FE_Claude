// Canvas engine: one WebGLRenderer per pane. Vanilla three, rendered on demand; a continuous loop
// runs only while video plays, the camera animates, a gizmo drag is active or a PC identifies.
// Every frame re-reconciles the scene with the document (cheap: a handful of objects), so there is
// exactly one code path from `pj.doc` / `pj.liveDoc` to pixels.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { toRaw } from 'vue'
import type { BlendMode, EntityRef, Id, ProjectDoc, Transform } from '@/core/model'
import { byId, currentVersion, feedTransport, groupFrame, groupOverlaps, groupSlice, regionFeeds, regionStack, type RegionFeed } from '@/core/resolve'
import { inv, mul, placeLeaf, sliceAff, type Aff } from '@/core/place'
import { acquire, isReady, sync } from '@/core/videoPool'
import { versionUrl } from '@/core/media'
import { useClockFn } from '@/core/clock'
import { useRuntime } from '@/core/store/runtime'
import { useProject } from '@/core/store/project'
import { fitDistance, fitOrtho, frameCentre, FULL, mediaSize, PX, shiftBox, snapRect, unionBox, uvMatrix, zoomAt, type Box2, type Guide, type Slice, type View2D } from './math'
import { localRect, membersBox, snapTargets } from './ops'
import { ui } from './state'

/** what is under the pointer: a region / group / display (Regions mode) or a clip's media on a region (Media mode) */
export interface Hit { ref: EntityRef; regionId?: Id }
type Media = HTMLVideoElement | HTMLImageElement
/** a clip's media on a region: surface UV → media UV, frame centre (region-local m), placed and frame size (px), the clip transform */
interface ClipMedia { clipId: Id; uvm: THREE.Matrix3; fc: { x: number; y: number }; m: { w: number; h: number }; fw: number; fh: number; t: Transform }

const FOV = 40
const DEG = Math.PI / 180
const r3 = (n: number) => Math.round(n * 1000) / 1000
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)

// one shader for every content quad: media UV = uvm × surface UV, outside 0..1 is not covered;
// `cuv` maps to the UV of the nested frame the media sits in (a precomp / region source), outside it is cut off
const VS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const FS = /* glsl */ `
uniform sampler2D tex; uniform mat3 uvm; uniform mat3 cuv; uniform float clipOn; uniform float opacity; uniform float wrap; uniform float blendMode; varying vec2 vUv;
void main() {
  vec2 m = (uvm * vec3(vUv, 1.0)).xy;
  vec2 k = (cuv * vec3(vUv, 1.0)).xy;
  if (clipOn > 0.5 && (k.x < 0.0 || k.x > 1.0 || k.y < 0.0 || k.y > 1.0)) discard;
  if (wrap > 0.5) m = fract(m); else if (m.x < 0.0 || m.x > 1.0 || m.y < 0.0 || m.y > 1.0) discard;
  vec4 c = texture2D(tex, m);
  float a = c.a * opacity;
  gl_FragColor = blendMode > 1.5 ? vec4(mix(vec3(1.0), c.rgb, a), 1.0) : blendMode > 0.5 ? vec4(c.rgb * a, 1.0) : vec4(c.rgb, a);
}`
// ponytail: media textures stay in their stored (sRGB) encoding and are written out untouched – no decode/encode
// round trip, so pixels match the source exactly; blending happens in sRGB space like a video mixer would.

function contentMaterial(tex: THREE.Texture | null = null) {
  return new THREE.ShaderMaterial({
    vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
    uniforms: { tex: { value: tex }, uvm: { value: new THREE.Matrix3() }, cuv: { value: new THREE.Matrix3() }, clipOn: { value: 0 }, opacity: { value: 1 }, wrap: { value: 0 }, blendMode: { value: 0 } },
  })
}
function setBlend(m: THREE.ShaderMaterial, b: BlendMode) {
  m.uniforms.blendMode.value = b === 'multiply' ? 2 : b === 'screen' ? 1 : 0
  if (b === 'add') m.blending = THREE.AdditiveBlending
  else if (b === 'screen') { m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcColorFactor }
  else if (b === 'multiply') { m.blending = THREE.CustomBlending; m.blendSrc = THREE.DstColorFactor; m.blendDst = THREE.ZeroFactor }
  else m.blending = THREE.NormalBlending
}

/** design token (Tailwind @theme var) as a three colour */
function token(name: string): THREE.Color {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()
  return new THREE.Color(v.startsWith('#') ? v : 'white')
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  draw(c.getContext('2d')!)
  return new THREE.CanvasTexture(c)
}

interface RNode { node: THREE.Group; surf: THREE.Group; body: THREE.Mesh; outline: THREE.LineLoop; leaves: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[]; text: THREE.Mesh; w: number; h: number; clips: Id[]; media: ClipMedia[]; seen: boolean }
interface GNode { node: THREE.Group; outline: THREE.LineLoop; box: THREE.Box3; blends: { zone: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; text: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> }[]; seen: boolean }
interface DNode { node: THREE.Group; body: THREE.Mesh; edges: THREE.LineSegments; frustum: THREE.LineSegments; key: string; seen: boolean }
interface MediaTarget { regionId: Id; clipId: Id; fc: { x: number; y: number }; m: { w: number; h: number }; t: Transform; tex: THREE.Texture | null }

export class CanvasEngine {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000)
  readonly persp = new THREE.PerspectiveCamera(FOV, 1, 0.05, 500)
  cam: THREE.Camera = this.ortho
  readonly orbit: OrbitControls
  readonly tc: TransformControls
  view: '2d' | '3d' = '2d'
  v2: View2D = { cx: 0, cy: 1.6, h: 8 }
  /** 1 = Front 2D board (top-level surfaces face the camera), 0 = real 3D poses */
  flat = 1
  W = 1; H = 1

  hover: Hit | null = null
  drop: Id | null = null
  /** region last clicked in Media mode (a clip may show on several) */
  mediaRegion: Id | null = null
  onAfterRender: () => void = () => {}
  onViewChange: () => void = () => {}

  private pj = useProject()
  private rt = useRuntime()
  private clock = useClockFn()
  private root = new THREE.Group()
  private grid: THREE.GridHelper
  private regions = new Map<Id, RNode>()
  private groups = new Map<Id, GNode>()
  private displays = new Map<Id, DNode>()
  private textures = new Map<Media, THREE.Texture>()
  private used = new Set<Media>()
  private plane = new THREE.PlaneGeometry(1, 1)
  private loop = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.5, -0.5), new THREE.Vector3(0.5, -0.5), new THREE.Vector3(0.5, 0.5), new THREE.Vector3(-0.5, 0.5)])
  private bodyMat = new THREE.MeshBasicMaterial({ color: 0x000000 })
  private c = { accent: token('accent'), warning: token('warning'), muted: token('muted'), fgMuted: token('fg-muted'), fg: token('fg'), region: token('node-region'), surface: token('surface'), bg: token('bg'), danger: token('danger') }
  private hatch = canvasTexture(64, 64, (g) => {
    g.fillStyle = 'rgba(240,82,79,0.18)'; g.fillRect(0, 0, 64, 64)
    g.strokeStyle = `#${this.c.danger.getHexString()}`; g.lineWidth = 10
    for (let i = -64; i < 128; i += 32) { g.beginPath(); g.moveTo(i, 64); g.lineTo(i + 64, 0); g.stroke() }
  })
  // projection blend zones of overlapping group members: light diagonal hatch
  private blendHatch = canvasTexture(64, 64, (g) => {
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, 0, 64, 64)
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 6
    for (let i = -64; i < 128; i += 32) { g.beginPath(); g.moveTo(i, 64); g.lineTo(i + 64, 0); g.stroke() }
  })
  private label = (text: string, pill = false) => canvasTexture(512, 96, (g) => {
    g.font = '500 44px -apple-system, "SF Pro Text", Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
    if (pill) { const w = g.measureText(text).width + 40; g.fillStyle = 'rgba(0,0,0,0.7)'; g.beginPath(); g.roundRect(256 - w / 2, 14, w, 68, 12); g.fill() }
    g.fillStyle = `#${(pill ? this.c.fg : this.c.fgMuted).getHexString()}`; g.fillText(text, 256, 48)
  })
  private blendLabels = new Map<string, THREE.MeshBasicMaterial>()
  /** texts of the blend labels drawn last frame (dev helper) */
  blendTexts: string[] = []
  private hoverLine = new THREE.LineLoop(this.loop, new THREE.LineBasicMaterial({ transparent: true, depthTest: false }))
  private guideLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, depthTest: false }))
  /** body drag in progress (see moveStart) */
  private mv: { refs: EntityRef[]; clip?: { id: Id; t0: { x: number; y: number } }; parent: THREE.Object3D; plane: THREE.Plane; p0: THREE.Vector3; starts: THREE.Vector3[]; rect: Box2 | null; others: Box2[]; commit: { key: string; at?: number } } | null = null
  /** ⌘/Ctrl held: no snapping (set by the pane from pointer events) */
  noSnap = false
  private noContent = new THREE.MeshBasicMaterial({ map: Object.assign(this.label('No content'), { colorSpace: THREE.SRGBColorSpace }), transparent: true, depthWrite: false })
  private missing = new THREE.MeshBasicMaterial({ map: Object.assign(this.label('Missing source'), { colorSpace: THREE.SRGBColorSpace }), transparent: true, depthWrite: false })
  // Media-mode gizmo target: a proxy at the media rect, with a ghost of the whole media (overflow shown dimmed)
  private proxy = new THREE.Object3D()
  private ghost = new THREE.Mesh(this.plane, contentMaterial())
  private ghostLine = new THREE.LineLoop(this.loop, new THREE.LineBasicMaterial({ color: 0xffffff }))
  private media: MediaTarget | null = null
  private drag: { commit: { key: string; at?: number }; w: number; h: number; scale: THREE.Vector3; tScale: { x: number; y: number }; proxyScale: THREE.Vector3 } | null = null
  private dragSerial = 0
  private anim: { t0: number; dur: number; apply: (k: number) => void; end?: () => void } | null = null
  private raf = 0
  private ro: ResizeObserver
  private saved3D: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null
  private ray = new THREE.Raycaster()

  readonly host: HTMLElement
  private getDoc: () => ProjectDoc
  constructor(host: HTMLElement, getDoc: () => ProjectDoc) {
    this.host = host
    this.getDoc = getDoc
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.software = /swiftshader|llvmpipe|software/i.test(rendererName(this.renderer))
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    const el = this.renderer.domElement
    el.style.display = 'block'; el.style.width = '100%'; el.style.height = '100%'; el.style.outline = 'none'
    host.appendChild(el)
    this.scene.background = this.c.bg
    this.scene.add(this.root)
    this.grid = new THREE.GridHelper(40, 40, this.c.muted, this.c.surface)
    this.scene.add(this.grid)
    this.ortho.position.set(0, 0, 100)

    this.orbit = new OrbitControls(this.persp, el)
    this.orbit.enabled = false
    this.orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null }
    this.orbit.addEventListener('change', () => this.requestRender())

    this.tc = new TransformControls(this.cam, el)
    this.tc.size = 0.8
    this.scene.add(this.tc.getHelper())
    this.tc.addEventListener('change', () => this.requestRender())
    this.tc.addEventListener('dragging-changed', (e) => this.onDragging(!!e.value))
    this.tc.addEventListener('objectChange', () => this.onGizmo())

    this.ghost.position.z = -0.002
    this.ghost.material.uniforms.opacity.value = 0.3
    this.ghostLine.position.z = 0.006
    this.proxy.add(this.ghost, this.ghostLine)
    this.hoverLine.renderOrder = 60
    this.guideLines.renderOrder = 100
    ;(this.guideLines.material as THREE.LineBasicMaterial).color.copy(this.c.danger)

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
  }

  // ---------- loop ----------
  requestRender = () => { if (!this.raf) this.raf = requestAnimationFrame(this.tick) }
  /** smoothed cost of one frame (ms), for the dev helper */
  frameMs = 0
  private lastFrame = 0
  private tick = (now: number) => {
    this.raf = 0
    // ponytail: on software GL every presented WebGL frame is read back by the compositor (~15 ms at 1080p),
    // so the canvas presents at most ~30 fps there – video frames are 25/30 fps anyway; the rest of the UI stays at 60
    if (this.software && now - this.lastFrame < 30) { this.requestRender(); return }
    this.lastFrame = now
    const t = performance.now()
    const keep = this.frame(now)
    this.frameMs = this.frameMs * 0.9 + (performance.now() - t) * 0.1
    if (keep) this.requestRender()
  }

  private resize() {
    const r = this.host.getBoundingClientRect()
    this.W = Math.max(1, r.width); this.H = Math.max(1, r.height)
    this.renderer.setSize(this.W, this.H, false)
    if (this.autoFit && this.view === '2d' && !this.anim) { const b = this.bounds(null); if (!b.isEmpty()) this.v2 = this.fit2D(b) }
    this.persp.aspect = this.W / this.H
    this.persp.updateProjectionMatrix()
    this.updateOrtho()
    this.requestRender()
  }
  private updateOrtho() {
    const { cx, cy, h } = this.v2, w = (h * this.W) / this.H
    Object.assign(this.ortho, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 })
    this.ortho.position.set(cx, cy, 100)
    this.ortho.updateProjectionMatrix()
    this.onViewChange()
  }
  get zoom() { return this.view === '2d' ? (this.H / this.v2.h / PX) * 100 : null }

  /** returns true when another frame is needed right away */
  frame(now = performance.now()): boolean {
    let keep = false
    if (this.anim) {
      const k = Math.min(1, (now - this.anim.t0) / this.anim.dur)
      this.anim.apply(ease(k))
      if (k >= 1) { const e = this.anim.end; this.anim = null; e?.() } else keep = true
    }
    const doc = toRaw(this.getDoc())
    this.syncScene(doc)
    keep = this.syncContent(doc) || keep
    keep = this.syncHighlights(doc, now) || keep
    this.syncGizmo()
    this.renderer.render(this.scene, this.cam)
    this.onAfterRender()
    return keep || !!this.drag
  }

  // ---------- scene graph ----------
  private pose(o: THREE.Object3D, p: Transform, flatten: boolean) {
    o.position.set(p.pos.x, p.pos.y, p.pos.z)
    o.scale.set(p.scale.x || 1, p.scale.y || 1, p.scale.z || 1)
    o.quaternion.setFromEuler(new THREE.Euler(p.rot.x, p.rot.y, p.rot.z))
    if (flatten && this.flat > 0) o.quaternion.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, p.rot.z)), this.flat)
  }

  private syncScene(doc: ProjectDoc) {
    for (const m of [this.regions, this.groups, this.displays]) for (const n of m.values()) n.seen = false
    for (const g of doc.groups) {
      let gn = this.groups.get(g.id)
      if (!gn) {
        gn = { node: new THREE.Group(), outline: new THREE.LineLoop(this.loop, new THREE.LineBasicMaterial({ transparent: true })), box: new THREE.Box3(), blends: [], seen: true }
        gn.node.add(gn.outline)
        gn.node.userData.ref = { kind: 'group', id: g.id }
        this.root.add(gn.node)
        this.groups.set(g.id, gn)
      }
      gn.seen = true
      this.pose(gn.node, g.pose, true)
    }
    for (const r of doc.regions) {
      let rn = this.regions.get(r.id)
      if (!rn) rn = this.makeRegion(r.id)
      rn.seen = true
      const parent = (r.groupId && this.groups.get(r.groupId)?.node) || this.root
      if (rn.node.parent !== parent) parent.add(rn.node)
      this.pose(rn.node, r.pose, true) // members face the camera on the board too
      rn.w = r.width; rn.h = r.height
      rn.surf.scale.set(r.width / PX, r.height / PX, 1)
      const tw = Math.min(1.2, (r.width / PX) * 0.6)
      rn.text.scale.set(tw, (tw * 96) / 512, 1)
    }
    const in3d = this.flat < 1
    for (const d of doc.displays) {
      const key = `${d.kind}:${d.width}x${d.height}`
      let dn = this.displays.get(d.id)
      if (dn && dn.key !== key) { this.disposeTree(dn.node); this.root.remove(dn.node); this.scene.remove(dn.frustum); dn.frustum.geometry.dispose(); this.displays.delete(d.id); dn = undefined }
      if (!dn) dn = this.makeDisplay(d.id, d.kind, d.width, d.height, key)
      dn.seen = true
      dn.node.visible = in3d
      this.pose(dn.node, d.pose, false)
    }
    this.grid.visible = in3d
    for (const [id, n] of this.regions) if (!n.seen) { this.disposeTree(n.node); n.node.removeFromParent(); this.regions.delete(id) }
    for (const [id, n] of this.displays) if (!n.seen) { this.disposeTree(n.node); n.node.removeFromParent(); this.scene.remove(n.frustum); n.frustum.geometry.dispose(); this.displays.delete(id) }
    for (const [id, n] of this.groups) if (!n.seen) { this.disposeTree(n.node); n.node.removeFromParent(); this.groups.delete(id) }
    this.scene.updateMatrixWorld()
    // group bounds in group-local space (outline + labels)
    this.blendTexts = []
    for (const [gid, gn] of this.groups) {
      const b = membersBox(doc, gid) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
      gn.box.set(new THREE.Vector3(b.minX, b.minY, 0), new THREE.Vector3(b.maxX, b.maxY, 0))
      const c = gn.box.getCenter(new THREE.Vector3()), s = gn.box.getSize(new THREE.Vector3())
      gn.outline.position.set(c.x, c.y, c.z + 0.008)
      gn.outline.scale.set(s.x + 0.04, s.y + 0.04, 1)
      // overlapping members blend (projection edge blending): hatch the zone, label its width
      const ov = groupOverlaps(doc, gid)
      ov.forEach((o, i) => {
        const bl = gn.blends[i] ?? this.makeBlend(gn)
        const w = o.w / PX, h = o.h / PX, text = `Blend ${Math.min(o.w, o.h)} px`
        bl.zone.visible = bl.text.visible = true
        bl.zone.position.set(b.minX + (o.x + o.w / 2) / PX, b.maxY - (o.y + o.h / 2) / PX, 0.005)
        bl.zone.scale.set(w, h, 1)
        bl.zone.material.uniforms.uvm.value.set(o.w / 60, 0, 0, 0, o.h / 60, 0, 0, 0, 1)
        const tw = Math.min(0.8, Math.max(0.36, w))
        bl.text.position.set(bl.zone.position.x, bl.zone.position.y, 0.0055)
        bl.text.scale.set(tw, (tw * 96) / 512, 1)
        bl.text.material = this.blendLabel(text)
        this.blendTexts.push(text)
      })
      for (let i = ov.length; i < gn.blends.length; i++) gn.blends[i].zone.visible = gn.blends[i].text.visible = false
    }
    // projector frustums: lens → corners of the regions its output is mapped to
    for (const d of doc.displays) {
      const dn = this.displays.get(d.id)!
      dn.frustum.visible = in3d && d.kind === 'projector'
      if (!dn.frustum.visible) continue
      const lens = dn.node.getWorldPosition(new THREE.Vector3())
      const pts: THREE.Vector3[] = []
      for (const m of doc.mappings) {
        if (m.pcId !== d.pcId || m.outputId !== d.outputId) continue
        const rn = this.regions.get(m.regionId)
        if (!rn) continue
        for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) pts.push(lens, rn.surf.localToWorld(new THREE.Vector3(x, y, 0)))
      }
      dn.frustum.geometry.setFromPoints(pts)
    }
  }

  private makeRegion(id: Id): RNode {
    const node = new THREE.Group(), surf = new THREE.Group()
    const body = new THREE.Mesh(this.plane, this.bodyMat)
    body.userData.hit = { ref: { kind: 'region', id }, regionId: id } satisfies Hit
    const outline = new THREE.LineLoop(this.loop, new THREE.LineBasicMaterial({ transparent: true }))
    outline.position.z = 0.006
    outline.renderOrder = 50
    const text = new THREE.Mesh(this.plane, this.noContent)
    text.position.z = 0.004
    text.renderOrder = 40
    surf.add(body, outline) // no content = the black body ("No content" on top)
    node.add(surf, text)
    node.userData.ref = { kind: 'region', id }
    const rn: RNode = { node, surf, body, outline, leaves: [], text, w: 1920, h: 1080, clips: [], media: [], seen: true }
    this.root.add(node)
    this.regions.set(id, rn)
    return rn
  }

  private makeBlend(gn: GNode) {
    const zone = new THREE.Mesh(this.plane, contentMaterial(this.blendHatch))
    zone.material.uniforms.wrap.value = 1
    zone.renderOrder = 45
    const text = new THREE.Mesh(this.plane, this.blendLabel(''))
    text.renderOrder = 46
    gn.node.add(zone, text)
    const bl = { zone, text }
    gn.blends.push(bl)
    return bl
  }
  private blendLabel(text: string) {
    let m = this.blendLabels.get(text)
    if (!m) {
      m = new THREE.MeshBasicMaterial({ map: Object.assign(this.label(text, true), { colorSpace: THREE.SRGBColorSpace }), transparent: true, depthWrite: false })
      m.userData.shared = true
      this.blendLabels.set(text, m)
    }
    return m
  }

  private makeDisplay(id: Id, kind: string, w: number, h: number, key: string): DNode {
    const node = new THREE.Group()
    const geo = kind === 'projector' ? new THREE.BoxGeometry(0.36, 0.14, 0.3) : new THREE.BoxGeometry(w / PX + 0.06, h / PX + 0.06, 0.05)
    const body = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: this.c.surface }))
    if (kind !== 'projector') body.position.z = -0.035 // bezel sits just behind the surface it shows
    body.userData.hit = { ref: { kind: 'display', id } } satisfies Hit
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ transparent: true }))
    edges.position.copy(body.position)
    node.add(body, edges)
    node.userData.ref = { kind: 'display', id }
    const frustum = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: this.c.fgMuted, transparent: true, opacity: 0.35 }))
    this.root.add(node)
    this.scene.add(frustum)
    const dn = { node, body, edges, frustum, key, seen: true }
    this.displays.set(id, dn)
    return dn
  }

  // ---------- content ----------
  private texFor(el: Media): THREE.Texture {
    let t = this.textures.get(el)
    if (!t) {
      t = el instanceof HTMLVideoElement ? (this.software ? this.smallVideoTexture(el) : new THREE.VideoTexture(el)) : new THREE.Texture(el)
      t.generateMipmaps = false
      t.minFilter = THREE.LinearFilter
      t.needsUpdate = true
      this.textures.set(el, t)
    }
    return t
  }

  /** software GL (SwiftShader: CI, VMs) – full-size video uploads cost ~10 ms each there */
  private software: boolean
  /**
   * ponytail: on software GL a video is copied into a 480 px canvas per new frame and that is uploaded,
   * which keeps 4+ playing videos at 60 fps. Real GPUs take the full-resolution VideoTexture path.
   */
  private smallVideoTexture(v: HTMLVideoElement): THREE.Texture {
    const c = document.createElement('canvas')
    const g = c.getContext('2d', { alpha: false })!
    const t = new THREE.CanvasTexture(c)
    const draw = () => {
      if (v.readyState >= 2 && v.videoWidth) {
        const w = Math.min(480, v.videoWidth), h = Math.round((w * v.videoHeight) / v.videoWidth)
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; t.dispose() }
        g.drawImage(v, 0, 0, w, h)
        t.needsUpdate = true
      }
      id = v.requestVideoFrameCallback(draw)
    }
    let id = v.requestVideoFrameCallback(draw)
    draw()
    t.addEventListener('dispose', () => v.cancelVideoFrameCallback(id))
    return t
  }

  private transportKey(f: RegionFeed, rid: Id) { return feedTransport(f, rid) }

  private leafMesh(rn: RNode, i: number) {
    let m = rn.leaves[i]
    if (!m) {
      m = new THREE.Mesh(this.plane, contentMaterial())
      m.position.z = 0.001 * (i + 1)
      m.renderOrder = i + 1
      rn.surf.add(m)
      rn.leaves[i] = m
    }
    return m
  }

  /** resolve each region's stack and draw it as layered quads. Returns true while video plays. */
  private syncContent(doc: ProjectDoc): boolean {
    const play = toRaw(this.rt.play)
    const feeds = regionFeeds(doc)
    const used = new Set<Media>()
    const sel = this.rt.primary
    const clips = new Map(doc.timelines.flatMap((t) => t.clips).map((c) => [c.id, c]))
    const selClip = ui.mode === 'media' && sel?.kind === 'clip' ? clips.get(sel.id) : undefined
    let media: MediaTarget | null = null
    let busy = false
    for (const r of doc.regions) {
      const rn = this.regions.get(r.id)!
      let n = 0, missing = false
      rn.clips = []
      rn.media = []
      for (const f of feeds[r.id] ?? []) {
        const g = f.groupId ? byId(doc.groups, f.groupId) : undefined
        let slice: Slice = FULL, fw = r.width, fh = r.height
        // a group's content frame is its members' bounding box (any 2D layout); each member shows its part of it
        const s = g && groupSlice(doc, r.id)
        if (g && s) {
          const gf = groupFrame(doc, g.id)
          fw = gf.width; fh = gf.height
          slice = s
        }
        const scaling = g?.scaling ?? r.scaling
        const playing = !!play[this.transportKey(f, r.id)]?.playing
        for (const leaf of regionStack(doc, r.id, this.clock, { [r.id]: [f] })) {
          const asset = byId(doc.assets, leaf.assetId)
          if (asset?.kind === 'audio') continue
          const v = asset && currentVersion(asset, leaf.version)
          const url = versionUrl(v)
          const mesh = this.leafMesh(rn, n++)
          const mat = mesh.material
          mesh.visible = true
          if (clips.has(leaf.path[0])) rn.clips.unshift(leaf.path[0])
          if (leaf.missing || !url || !v) {
            missing = true
            mat.uniforms.tex.value = this.hatch
            mat.uniforms.wrap.value = 1
            mat.uniforms.uvm.value.set(r.width / 240, 0, 0, 0, r.height / 240, 0, 0, 0, 1)
            mat.uniforms.opacity.value = 1
            mat.uniforms.clipOn.value = 0
            setBlend(mat, 'normal')
            continue
          }
          // a region source shares the decoder (and transport) of the region it comes from: same frame, no extra seek
          const el = acquire(url, `cv:${leaf.slot ?? `${g?.id ?? r.id}:${leaf.path.join('>') || leaf.assetId}`}`, asset!.kind === 'image' ? 'image' : undefined)
          used.add(el)
          const plays = leaf.transport ? !!play[leaf.transport]?.playing : playing
          if (el instanceof HTMLVideoElement) { sync(el, leaf.time, plays); if (plays) busy = true }
          // placement does not wait for the decoder: Media-mode picking / dragging work while a video (re)loads
          const nat = el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]
          const S = sliceAff(slice, fw, fh)
          const pl = placeLeaf(scaling, fw, fh, leaf, v.width || nat[0], v.height || nat[1])
          const set3 = (u: THREE.Matrix3, a: Aff) => u.set(a[0], a[1], a[2], a[3], a[4], a[5], 0, 0, 1)
          set3(mat.uniforms.uvm.value, mul(inv(pl.media), S))
          // ponytail: cut to the outermost nested frame only (the clip's own rect); deeper frames rarely stick out of it
          if (pl.clips.length) set3(mat.uniforms.cuv.value, mul(inv(pl.clips[0]), S))
          mat.uniforms.clipOn.value = pl.clips.length ? 1 : 0
          // Media mode edits the top clip: its media, or the whole frame of a precomp / region source
          const f0 = leaf.frames?.[0]
          const m = f0 ? mediaSize(f0.fit ?? scaling, fw, fh, f0.w ?? fw, f0.h ?? fh) : mediaSize(scaling, fw, fh, v.width || nat[0], v.height || nat[1])
          const top = clips.get(leaf.path[0])
          if (top) {
            const e = uvMatrix(slice, fw, fh, m, top.transform)
            rn.media.push({ clipId: top.id, uvm: new THREE.Matrix3().set(e[0], e[1], e[2], e[3], e[4], e[5], 0, 0, 1), fc: frameCentre(slice, fw, fh), m, fw, fh, t: top.transform })
          }
          const tex = isReady(el) ? this.texFor(el) : null
          const own = selClip && (top?.id === selClip.id || (!f0 && leaf.path.includes(selClip.id)))
          if (selClip && own && (!media || this.mediaRegion === r.id))
            media = { regionId: r.id, clipId: selClip.id, fc: frameCentre(slice, fw, fh), m, t: selClip.transform, tex: f0 ? null : tex }
          if (!tex) { mesh.visible = false; busy = true; continue }
          mat.uniforms.tex.value = tex
          mat.uniforms.wrap.value = 0
          mat.uniforms.opacity.value = leaf.opacity
          setBlend(mat, leaf.blend)
        }
      }
      for (let i = n; i < rn.leaves.length; i++) rn.leaves[i].visible = false
      const shown = rn.leaves.some((l) => l.visible)
      rn.text.visible = !shown || missing
      rn.text.material = missing ? this.missing : this.noContent
    }
    // pause what this canvas no longer shows (pool elements are per slot, so these are ours)
    for (const el of this.used) if (!used.has(el) && el instanceof HTMLVideoElement && !el.paused) el.pause()
    this.used = used
    this.media = media
    return busy
  }

  // ---------- highlight / identify ----------
  private syncHighlights(doc: ProjectDoc, now: number): boolean {
    const sel = new Set(this.rt.selection.map((s) => `${s.kind}:${s.id}`))
    const hov = this.hover ? `${this.hover.ref.kind}:${this.hover.ref.id}` : ''
    const pcs = toRaw(this.rt.pcs)
    const ident = new Set(Object.keys(pcs).filter((id) => (pcs[id].identifyUntil ?? 0) > now))
    const blink = Math.floor(now / 350) % 2 === 0
    const identRegions = new Set(doc.mappings.filter((m) => ident.has(m.pcId)).map((m) => m.regionId))
    const mediaRegion = this.media?.regionId
    const set = (mat: THREE.LineBasicMaterial, col: THREE.Color, op = 1) => { mat.color.copy(col); mat.opacity = op }
    for (const r of doc.regions) {
      const rn = this.regions.get(r.id)!
      const mat = rn.outline.material as THREE.LineBasicMaterial
      const k = `region:${r.id}`
      if (this.drop === r.id) set(mat, this.c.region)
      else if (identRegions.has(r.id) && blink) set(mat, this.c.warning)
      else if (sel.has(k) || mediaRegion === r.id) set(mat, this.c.accent)
      else if (r.groupId && sel.has(`group:${r.groupId}`)) set(mat, this.c.accent, 0.55)
      else if (hov === k) set(mat, this.c.fgMuted)
      else set(mat, this.c.muted)
    }
    for (const [gid, gn] of this.groups) {
      const mat = gn.outline.material as THREE.LineBasicMaterial
      const k = `group:${gid}`
      gn.outline.visible = sel.has(k) || hov === k || this.drop === gid
      set(mat, this.drop === gid ? this.c.region : sel.has(k) ? this.c.accent : this.c.fgMuted)
    }
    for (const d of doc.displays) {
      const dn = this.displays.get(d.id)!
      const mat = dn.edges.material as THREE.LineBasicMaterial
      const k = `display:${d.id}`
      if (d.pcId && ident.has(d.pcId) && blink) set(mat, this.c.warning)
      else if (sel.has(k)) set(mat, this.c.accent)
      else if (hov === k) set(mat, this.c.fg)
      else set(mat, this.c.fgMuted, 0.6)
    }
    // Media mode hover: outline of the media under the pointer (its full placed rect)
    const hc = this.hover?.ref.kind === 'clip' ? this.hover : null
    const hrn = hc?.regionId ? this.regions.get(hc.regionId) : undefined
    const hmd = hrn?.media.find((m) => m.clipId === hc!.ref.id)
    this.hoverLine.visible = !!hmd
    if (hrn && hmd) {
      if (this.hoverLine.parent !== hrn.node) hrn.node.add(this.hoverLine)
      placeMedia(this.hoverLine, hmd.fc, hmd.m, hmd.t)
      this.hoverLine.position.z = 0.007
      set(this.hoverLine.material as THREE.LineBasicMaterial, this.c.fg, 0.9)
    }
    return ident.size > 0
  }

  // ---------- gizmo ----------
  private syncGizmo() {
    const p = this.rt.primary
    let obj: THREE.Object3D | null = null
    // Live output locks regions (no gizmo) but media stays editable – those edits go on air
    const editable = !this.anim
    if (editable && !ui.live && ui.mode === 'regions' && p) {
      if (p.kind === 'region') obj = this.regions.get(p.id)?.node ?? null
      else if (p.kind === 'group') obj = this.groups.get(p.id)?.node ?? null
      else if (p.kind === 'display' && this.view === '3d') obj = this.displays.get(p.id)?.node ?? null
    }
    const m = this.media
    if (m && ui.mode === 'media') {
      const rn = this.regions.get(m.regionId)!
      if (this.proxy.parent !== rn.node) rn.node.add(this.proxy)
      this.proxy.visible = true
      if (this.tc.object !== this.proxy || !this.drag) placeMedia(this.proxy, m.fc, m.m, m.t)
      this.ghost.material.uniforms.tex.value = m.tex
      this.ghost.visible = !!m.tex
      this.ghost.material.uniforms.uvm.value.identity()
      if (editable) obj = this.proxy
    } else this.proxy.visible = false
    const two = this.view === '2d' || obj === this.proxy
    this.tc.showZ = !two || ui.tool === 'rotate'
    this.tc.showX = !(two && ui.tool === 'rotate')
    this.tc.showY = !(two && ui.tool === 'rotate')
    this.tc.setMode(ui.tool)
    this.tc.setSpace(obj === this.proxy ? 'local' : 'world')
    this.tc.camera = this.cam
    if (obj !== this.tc.object) obj ? this.tc.attach(obj) : this.tc.detach()
    this.tc.getHelper().visible = !!obj
    this.proxy.updateMatrixWorld()
  }

  private onDragging(on: boolean) {
    this.orbit.enabled = !on && this.view === '3d' && !this.anim
    const o = this.tc.object
    if (!on || !o) { this.drag = null; this.showGuides(null); return }
    const ref = o.userData.ref as EntityRef | undefined
    const rn = ref?.kind === 'region' ? this.regions.get(ref.id) : undefined
    this.drag = { commit: { key: `canvas-gizmo-${++this.dragSerial}` }, w: rn?.w ?? 0, h: rn?.h ?? 0, scale: o.scale.clone(), tScale: { x: this.media?.t.scale.x ?? 1, y: this.media?.t.scale.y ?? 1 }, proxyScale: this.proxy.scale.clone() }
    this.requestRender()
  }

  /**
   * One undo step per drag. ponytail: the history merges a coalesce key only within 800 ms, so a slow frame or a pause
   * mid-drag would split the drag; after such a gap its own step is undone and redone whole (drag commits are absolute).
   */
  private dragCommit(g: { key: string; at?: number }, label: string, fn: (d: ProjectDoc) => void, live = false) {
    if (g.at && Date.now() - g.at > 600 && this.pj.undoLabel === label) this.pj.undo()
    this.pj.commit(label, fn, { coalesce: g.key, live })
    g.at = Date.now()
  }

  private onGizmo() {
    const o = this.tc.object, dr = this.drag
    if (!o || !dr) return
    const key = dr.commit
    const verb = ui.tool === 'translate' ? 'Move' : ui.tool === 'rotate' ? 'Rotate' : 'Scale'
    if (o === this.proxy) {
      const m = this.media
      if (!m) return
      this.dragCommit(key, `${verb} media`, (d) => {
        const c = d.timelines.flatMap((t) => t.clips).find((x) => x.id === m.clipId)
        if (!c) return
        const t = c.transform
        t.pos.x = Math.round((o.position.x - m.fc.x) * PX); t.pos.y = Math.round((o.position.y - m.fc.y) * PX)
        t.rot.z = Math.round(new THREE.Euler().setFromQuaternion(o.quaternion).z / DEG * 10) / 10
        t.scale.x = r3((dr.tScale.x * o.scale.x) / dr.proxyScale.x); t.scale.y = r3((dr.tScale.y * o.scale.y) / dr.proxyScale.y)
      }, ui.live)
      return
    }
    const ref = o.userData.ref as EntityRef
    const two = this.view === '2d'
    if (ui.tool === 'translate' && two) {
      // snap the gizmo move like a body drag: rect at the gizmo position vs. the neighbours
      const doc = toRaw(this.getDoc())
      const r0 = localRect(doc, ref), e0 = ref.kind === 'region' ? byId(doc.regions, ref.id) : byId(doc.groups, ref.id)
      const s = r0 && e0 && !this.noSnap ? snapRect(shiftBox(r0, o.position.x - e0.pose.pos.x, o.position.y - e0.pose.pos.y), snapTargets(doc, [ref]), this.snapTol()) : null
      if (s) { o.position.x += s.dx; o.position.y += s.dy }
      this.showGuides(s && o.parent, s?.guides ?? [], o.position.z + 0.02)
    }
    this.dragCommit(key, `${verb} ${ref.kind}`, (d) => {
      const e = ref.kind === 'region' ? byId(d.regions, ref.id) : ref.kind === 'group' ? byId(d.groups, ref.id) : byId(d.displays, ref.id)
      if (!e) return
      const p = e.pose
      p.pos.x = r3(o.position.x); p.pos.y = r3(o.position.y)
      if (!two) p.pos.z = r3(o.position.z)
      if (ui.tool === 'rotate') {
        const er = new THREE.Euler().setFromQuaternion(o.quaternion)
        p.rot.z = r3(er.z)
        if (!two) { p.rot.x = r3(er.x); p.rot.y = r3(er.y) }
      }
      if (ui.tool === 'scale') {
        if (ref.kind === 'region' && 'width' in e) {
          e.width = Math.max(16, Math.round((dr.w * o.scale.x) / dr.scale.x))
          e.height = Math.max(16, Math.round((dr.h * o.scale.y) / dr.scale.y))
        } else {
          p.scale.x = r3(o.scale.x); p.scale.y = r3(o.scale.y)
          if (!two) p.scale.z = r3(o.scale.z)
        }
      }
    })
  }

  // ---------- picking / projection ----------
  private aim(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect()
    this.ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.cam)
  }
  private bodyHit(clientX: number, clientY: number) {
    this.aim(clientX, clientY)
    const objs: THREE.Object3D[] = [...this.regions.values()].map((n) => n.body)
    if (this.flat < 1) for (const d of this.displays.values()) objs.push(d.body)
    return this.ray.intersectObjects(objs, false)[0]
  }
  /** the surface under a point: region (or display in 3D), whatever is shown on it */
  pick(clientX: number, clientY: number): Hit | null {
    return (this.bodyHit(clientX, clientY)?.object.userData.hit as Hit | undefined) ?? null
  }
  /** Media mode: the top-most clip whose media is drawn under the point (empty surface parts hit nothing) */
  pickMedia(clientX: number, clientY: number): Hit | null {
    const h = this.bodyHit(clientX, clientY)
    const rid = (h?.object.userData.hit as Hit | undefined)?.regionId
    const rn = rid ? this.regions.get(rid) : undefined
    if (!rn || !h?.uv) return null
    for (let i = rn.media.length - 1; i >= 0; i--) {
      const md = rn.media[i]
      const m = new THREE.Vector3(h.uv.x, h.uv.y, 1).applyMatrix3(md.uvm)
      if (m.x >= 0 && m.x <= 1 && m.y >= 0 && m.y <= 1) return { ref: { kind: 'clip', id: md.clipId }, regionId: rid }
    }
    return null
  }
  /** clips drawn on any region right now */
  onScreenClips(): Id[] { return [...new Set([...this.regions.values()].flatMap((n) => n.media.map((m) => m.clipId)))] }

  // ---------- body drag (move without the gizmo), snapping, marquee ----------
  private snapTol() { return (8 * this.v2.h) / this.H } // 8 screen px on the Front board
  private showGuides(parent: THREE.Object3D | null, guides: Guide[] = [], z = 0) {
    this.guideLines.visible = !!parent && guides.length > 0
    if (!parent || !guides.length) return
    if (this.guideLines.parent !== parent) parent.add(this.guideLines)
    this.guideLines.geometry.setFromPoints(guides.flatMap((g) => g.axis === 'x'
      ? [new THREE.Vector3(g.at, g.from, z), new THREE.Vector3(g.at, g.to, z)]
      : [new THREE.Vector3(g.from, g.at, z), new THREE.Vector3(g.to, g.at, z)]))
  }
  private nodeOf(r: EntityRef) {
    return r.kind === 'region' ? this.regions.get(r.id)?.node : r.kind === 'group' ? this.groups.get(r.id)?.node : r.kind === 'display' ? this.displays.get(r.id)?.node : undefined
  }
  private planeAt(clientX: number, clientY: number, plane: THREE.Plane) {
    this.aim(clientX, clientY)
    return this.ray.ray.intersectPlane(plane, new THREE.Vector3())
  }
  /**
   * Start moving `hit` by dragging its body: a clip's media (Media mode), or a region / group / display plus the
   * other `refs` (the selection) that share its parent. Moves happen in the object's own plane.
   */
  moveStart(hit: Hit, refs: EntityRef[], clientX: number, clientY: number): boolean {
    const doc = toRaw(this.getDoc())
    let obj: THREE.Object3D | undefined, rect: Box2 | null = null, others: Box2[] = [], starts: THREE.Vector3[] = []
    let clip: { id: Id; t0: { x: number; y: number } } | undefined
    if (hit.ref.kind === 'clip') {
      const rn = hit.regionId ? this.regions.get(hit.regionId) : undefined
      const md = rn?.media.find((m) => m.clipId === hit.ref.id)
      if (!rn || !md) return false
      obj = rn.node
      clip = { id: md.clipId, t0: { x: md.t.pos.x, y: md.t.pos.y } }
      // media snaps to its region's edges / centre and to the (group) frame
      const c = { x: md.fc.x + md.t.pos.x / PX, y: md.fc.y + md.t.pos.y / PX }, hw = (md.m.w * md.t.scale.x) / PX / 2, hh = (md.m.h * md.t.scale.y) / PX / 2
      rect = { minX: c.x - hw, maxX: c.x + hw, minY: c.y - hh, maxY: c.y + hh }
      const sw = rn.w / PX / 2, sh = rn.h / PX / 2, fw = md.fw / PX / 2, fh = md.fh / PX / 2
      others = [{ minX: -sw, maxX: sw, minY: -sh, maxY: sh }, { minX: md.fc.x - fw, maxX: md.fc.x + fw, minY: md.fc.y - fh, maxY: md.fc.y + fh }]
    } else {
      obj = this.nodeOf(hit.ref)
      if (!obj?.parent) return false
      refs = [hit.ref, ...refs.filter((r) => (r.kind !== hit.ref.kind || r.id !== hit.ref.id) && this.nodeOf(r)?.parent === obj!.parent)]
      starts = refs.map((r) => { const p = this.nodeOf(r)!.position; return p.clone() })
      rect = unionBox(refs.map((r) => localRect(doc, r)).filter((b): b is Box2 => !!b))
      others = snapTargets(doc, refs)
    }
    obj.updateMatrixWorld()
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).transformDirection(obj.matrixWorld), obj.getWorldPosition(new THREE.Vector3()))
    const parent = clip ? obj : obj.parent!
    const p = this.planeAt(clientX, clientY, plane)
    if (!p) return false
    this.mv = { refs, clip, parent, plane, p0: parent.worldToLocal(p), starts, rect, others, commit: { key: `canvas-move-${++this.dragSerial}` } }
    return true
  }
  /** follow the pointer: `lock` = Shift (dominant axis only), `free` = ⌘/Ctrl (no snapping) */
  moveTo(clientX: number, clientY: number, lock: boolean, free: boolean) {
    const m = this.mv
    const p = m && this.planeAt(clientX, clientY, m.plane)
    if (!m || !p) return
    const d = m.parent.worldToLocal(p).sub(m.p0)
    const ax = Math.abs(d.x) >= Math.abs(d.y) && Math.abs(d.x) >= Math.abs(d.z) ? 'x' : Math.abs(d.y) >= Math.abs(d.z) ? 'y' : 'z'
    if (lock) for (const k of ['x', 'y', 'z'] as const) if (k !== ax) d[k] = 0
    const s = !free && m.rect && this.view === '2d' && this.flat === 1 ? snapRect(shiftBox(m.rect, d.x, d.y), m.others, this.snapTol()) : null
    if (s) {
      if (!lock || ax === 'x') d.x += s.dx
      if (!lock || ax === 'y') d.y += s.dy
    }
    const z = m.clip ? 0.01 : Math.max(...m.starts.map((v) => v.z)) + 0.02
    this.showGuides(s && m.parent, (s?.guides ?? []).filter((g) => !lock || g.axis === ax), z)
    if (m.clip) {
      const { id, t0 } = m.clip
      this.dragCommit(m.commit, 'Move media', (doc) => {
        const c = doc.timelines.flatMap((t) => t.clips).find((x) => x.id === id)
        if (c) { c.transform.pos.x = Math.round(t0.x + d.x * PX); c.transform.pos.y = Math.round(t0.y + d.y * PX) }
      }, ui.live)
      return
    }
    const one = m.refs.length === 1 ? m.refs[0].kind : `${m.refs.length} objects`
    this.dragCommit(m.commit, `Move ${one}`, (doc) => m.refs.forEach((r, i) => {
      const e = r.kind === 'region' ? byId(doc.regions, r.id) : r.kind === 'group' ? byId(doc.groups, r.id) : byId(doc.displays, r.id)
      if (e) { e.pose.pos.x = r3(m.starts[i].x + d.x); e.pose.pos.y = r3(m.starts[i].y + d.y); e.pose.pos.z = r3(m.starts[i].z + d.z) }
    }))
  }
  moveEnd() { this.mv = null; this.showGuides(null); this.requestRender() }
  /** a body drag in the 3D room pauses orbiting (left-drag) for its duration */
  holdOrbit(hold: boolean) { this.orbit.enabled = !hold && this.view === '3d' && !this.anim && !this.drag }

  /** marquee (pane px): regions / groups it touches (Regions mode) or the clips whose visible media it touches (Media mode) */
  marquee(b: Box2, mode: 'media' | 'regions'): EntityRef[] {
    const doc = toRaw(this.getDoc())
    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
    const onScreen = (m: THREE.Matrix4) => unionBox(corners.map(([x, y]) => this.toScreen(new THREE.Vector3(x, y, 0).applyMatrix4(m))).filter((q) => !!q).map((q) => ({ minX: q!.x, maxX: q!.x, minY: q!.y, maxY: q!.y })))
    const meet = (a: Box2, c: Box2) => a.minX <= c.maxX && a.maxX >= c.minX && a.minY <= c.maxY && a.maxY >= c.minY
    const out = new Map<string, EntityRef>()
    const o = new THREE.Object3D()
    for (const r of doc.regions) {
      const rn = this.regions.get(r.id)
      const surf = rn && onScreen(rn.surf.matrixWorld)
      if (!rn || !surf || !meet(surf, b)) continue
      if (mode === 'regions') { out.set(r.groupId ?? r.id, r.groupId ? { kind: 'group', id: r.groupId } : { kind: 'region', id: r.id }); continue }
      for (const md of rn.media) { // the visible part of the media: its placed rect within the surface
        placeMedia(o, md.fc, md.m, md.t)
        o.updateMatrix()
        const s = onScreen(rn.node.matrixWorld.clone().multiply(o.matrix))
        const vis = s && { minX: Math.max(s.minX, surf.minX), maxX: Math.min(s.maxX, surf.maxX), minY: Math.max(s.minY, surf.minY), maxY: Math.min(s.maxY, surf.maxY) }
        if (vis && vis.minX <= vis.maxX && vis.minY <= vis.maxY && meet(vis, b)) out.set(md.clipId, { kind: 'clip', id: md.clipId })
      }
    }
    return [...out.values()]
  }
  /** pane-relative CSS px of a world point; null behind the camera */
  toScreen(v: THREE.Vector3): { x: number; y: number } | null {
    const p = v.clone().project(this.cam)
    if (p.z > 1 || p.z < -1) return null
    return { x: ((p.x + 1) / 2) * this.W, y: ((1 - p.y) / 2) * this.H }
  }
  /** world point of an object: its top-left corner ('tl') or centre ('c') */
  anchor(ref: EntityRef, where: 'tl' | 'tr' | 'c'): THREE.Vector3 | null {
    if (ref.kind === 'region') {
      const rn = this.regions.get(ref.id)
      return rn ? rn.surf.localToWorld(where === 'c' ? new THREE.Vector3() : new THREE.Vector3(where === 'tl' ? -0.5 : 0.5, 0.5, 0)) : null
    }
    if (ref.kind === 'group') {
      const gn = this.groups.get(ref.id)
      if (!gn) return null
      return gn.node.localToWorld(where !== 'c' ? new THREE.Vector3(where === 'tl' ? gn.box.min.x : gn.box.max.x, gn.box.max.y, gn.box.max.z) : gn.box.getCenter(new THREE.Vector3()))
    }
    if (ref.kind === 'display') {
      const dn = this.displays.get(ref.id)
      if (!dn || !dn.node.visible) return null
      return dn.node.localToWorld(new THREE.Vector3(0, where === 'c' ? 0 : 0.2, 0))
    }
    if (ref.kind === 'clip') {
      const rid = [...this.regions].find(([, n]) => n.clips.includes(ref.id))?.[0]
      return rid ? this.anchor({ kind: 'region', id: rid }, where) : null
    }
    return null
  }
  regionClips(id: Id) { return this.regions.get(id)?.clips ?? [] }
  /** is the gizmo under the pointer / in use (so clicks don't change selection) */
  get gizmoActive() { return !!this.drag || (this.tc.getHelper().visible && this.tc.axis !== null) }

  // ---------- views ----------
  private bounds(refs: EntityRef[] | null): THREE.Box3 {
    const b = new THREE.Box3()
    const add = (o: THREE.Object3D) => b.expandByObject(o)
    if (!refs) {
      for (const r of this.regions.values()) add(r.body)
      if (this.flat < 1) for (const d of this.displays.values()) add(d.body)
      return b
    }
    for (const ref of refs) {
      if (ref.kind === 'region') { const n = this.regions.get(ref.id); if (n) add(n.body) }
      else if (ref.kind === 'group') { for (const [, n] of this.regions) if (n.node.parent === this.groups.get(ref.id)?.node) add(n.body) }
      else if (ref.kind === 'display') { const n = this.displays.get(ref.id); if (n) add(n.body) }
      else if (ref.kind === 'clip') { for (const n of this.regions.values()) if (n.clips.includes(ref.id)) add(n.body) }
    }
    return b
  }
  /** bounds as they will be at flat = f (poses depend on the board flattening) */
  private boundsAt(f: number, refs: EntityRef[] | null) {
    const keep = this.flat
    this.flat = f
    this.syncScene(toRaw(this.getDoc()))
    const b = this.bounds(refs)
    this.flat = keep
    this.syncScene(toRaw(this.getDoc()))
    return b
  }
  private fit2D(b: THREE.Box3): View2D {
    return fitOrtho({ minX: b.min.x, maxX: b.max.x, minY: b.min.y, maxY: b.max.y }, this.W / this.H, 0.12)
  }
  private fit3D(b: THREE.Box3, dir?: THREE.Vector3) {
    const s = b.getBoundingSphere(new THREE.Sphere())
    const d = fitDistance(Math.max(s.radius, 0.5), FOV, this.W / this.H) * 1.05
    const v = (dir ?? new THREE.Vector3(0.45, 0.5, 1)).clone().normalize()
    return { target: s.center.clone(), pos: s.center.clone().addScaledVector(v, d) }
  }

  private animate(dur: number, apply: (k: number) => void, end?: () => void) {
    this.anim = { t0: performance.now(), dur, apply, end }
    this.orbit.enabled = false
    this.requestRender()
  }

  /** frame the given objects (null = everything) */
  frameRefs(refs: EntityRef[] | null) {
    if (this.anim) return
    this.autoFit = !refs
    if (refs && refs.some((r) => r.kind === 'display') && this.view === '2d') { ui.view = '3d'; this.setView('3d', refs); return }
    const b = this.bounds(refs)
    if (b.isEmpty()) return
    if (this.view === '2d') {
      const from = { ...this.v2 }, to = this.fit2D(b)
      this.animate(260, (k) => { this.v2 = { cx: from.cx + (to.cx - from.cx) * k, cy: from.cy + (to.cy - from.cy) * k, h: from.h + (to.h - from.h) * k }; this.updateOrtho() })
    } else {
      const p0 = this.persp.position.clone(), t0 = this.orbit.target.clone()
      const to = this.fit3D(b, p0.clone().sub(t0))
      this.animate(320, (k) => { this.persp.position.lerpVectors(p0, to.pos, k); this.orbit.target.lerpVectors(t0, to.target, k); this.persp.lookAt(this.orbit.target) }, () => { this.orbit.enabled = true; this.orbit.update() })
    }
  }

  /** first framing after mount */
  /** the 2D board keeps fitting everything on resize until the user pans/zooms/frames */
  private autoFit = true
  fitAllNow() {
    this.autoFit = true
    this.syncScene(toRaw(this.getDoc()))
    const b = this.bounds(null)
    if (!b.isEmpty()) { this.v2 = this.fit2D(b); this.updateOrtho() }
    this.requestRender()
  }

  /** animated switch between the Front 2D board (ortho) and the 3D room (perspective + orbit) */
  setView(v: '2d' | '3d', frame: EntityRef[] | null = null) {
    if (v === this.view && !frame) return
    const front = (vw: View2D) => ({ pos: new THREE.Vector3(vw.cx, vw.cy, vw.h / 2 / Math.tan((FOV * DEG) / 2)), target: new THREE.Vector3(vw.cx, vw.cy, 0) })
    if (v === '3d') {
      const from = this.view === '2d' ? front(this.v2) : { pos: this.persp.position.clone(), target: this.orbit.target.clone() }
      const b = this.boundsAt(0, frame)
      const to = frame || !this.saved3D ? this.fit3D(b) : this.saved3D
      this.view = '3d'
      this.cam = this.persp
      this.persp.position.copy(from.pos); this.persp.lookAt(from.target)
      const f0 = this.flat
      this.animate(520, (k) => {
        this.persp.position.lerpVectors(from.pos, to.pos, k)
        this.orbit.target.lerpVectors(from.target, to.target, k)
        this.persp.lookAt(this.orbit.target)
        this.flat = f0 * (1 - k)
      }, () => { this.orbit.enabled = true; this.orbit.update(); this.onViewChange() })
    } else {
      this.saved3D = { pos: this.persp.position.clone(), target: this.orbit.target.clone() }
      const to2 = this.fit2D(this.boundsAt(1, frame))
      const to = front(to2)
      const from = { ...this.saved3D }
      this.animate(520, (k) => {
        this.persp.position.lerpVectors(from.pos, to.pos, k)
        this.orbit.target.lerpVectors(from.target, to.target, k)
        this.persp.lookAt(this.orbit.target)
        this.flat = k
      }, () => { this.view = '2d'; this.cam = this.ortho; this.v2 = to2; this.updateOrtho() })
    }
  }

  pan(dx: number, dy: number) {
    if (this.view !== '2d' || this.anim) return
    this.autoFit = false
    const k = this.v2.h / this.H
    this.v2 = { ...this.v2, cx: this.v2.cx - dx * k, cy: this.v2.cy + dy * k }
    this.updateOrtho()
    this.requestRender()
  }
  /** wheel zoom around a pane-relative point */
  zoomBy(x: number, y: number, factor: number) {
    if (this.view !== '2d' || this.anim) return
    this.autoFit = false
    const { cx, cy, h } = this.v2
    const wx = cx + (x / this.W - 0.5) * (h * this.W) / this.H, wy = cy - (y / this.H - 0.5) * h
    const f = Math.min(Math.max(factor, 0.2 / h), 400 / h)
    this.v2 = zoomAt(this.v2, wx, wy, f)
    this.updateOrtho()
    this.requestRender()
  }

  // ---------- teardown ----------
  private disposeTree(o: THREE.Object3D) {
    o.traverse((x) => {
      const m = x as THREE.Mesh
      if (m.geometry && m.geometry !== this.plane && m.geometry !== this.loop) m.geometry.dispose()
      const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : []
      for (const mat of mats) if (mat !== this.bodyMat && mat !== this.noContent && mat !== this.missing && !mat.userData.shared) mat.dispose()
    })
  }
  dispose() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.ro.disconnect()
    this.tc.detach(); this.tc.dispose(); this.orbit.dispose()
    for (const el of this.used) if (el instanceof HTMLVideoElement) el.pause()
    this.disposeTree(this.scene)
    for (const d of this.displays.values()) d.frustum.geometry.dispose()
    for (const t of this.textures.values()) t.dispose()
    for (const t of [this.hatch, this.blendHatch]) t.dispose()
    for (const m of [this.bodyMat, this.noContent, this.missing, ...this.blendLabels.values()]) { m.map?.dispose(); m.dispose() }
    this.guideLines.geometry.dispose()
    this.plane.dispose(); this.loop.dispose(); this.grid.geometry.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }
}

/** place an object on a clip's media rect (region-local: frame centre + clip offset, rotation, placed size) */
function placeMedia(o: THREE.Object3D, fc: { x: number; y: number }, m: { w: number; h: number }, t: Transform) {
  o.position.set(fc.x + t.pos.x / PX, fc.y + t.pos.y / PX, 0)
  o.rotation.set(0, 0, t.rot.z * DEG)
  o.scale.set((m.w * t.scale.x) / PX || 1e-3, (m.h * t.scale.y) / PX || 1e-3, 1)
}

function rendererName(r: THREE.WebGLRenderer): string {
  const gl = r.getContext()
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
}
