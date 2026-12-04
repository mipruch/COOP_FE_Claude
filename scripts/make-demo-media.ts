// Generates the seed project's demo media into public/demo with ffmpeg.
// VP9/WebM is used because it plays in every Chromium build (Playwright's included,
// which lacks proprietary H.264). Run: bun scripts/make-demo-media.ts
import { spawnSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'

const out = 'public/demo'
mkdirSync(out, { recursive: true })
const font = '/usr/share/fonts/opentype/inter/InterDisplay-SemiBold.otf'

type Video = { file: string; title: string; dur: number; colors: string[]; speed: number }
const videos: Video[] = [
  { file: 'intro', title: 'Intro – Black Hall', dur: 42, colors: ['0xff8a65', '0xffd54f', '0x26c6da', '0x00897b'], speed: 0.012 },
  { file: 'forest', title: 'Scene 02 – Forest', dur: 88, colors: ['0x1b5e20', '0x66bb6a', '0x00bfa5', '0xc5e1a5'], speed: 0.01 },
  { file: 'particles', title: 'Particles Overlay', dur: 45, colors: ['0x7c4dff', '0xff4081', '0x536dfe', '0xea80fc'], speed: 0.02 },
  { file: 'finale', title: 'Finale Loop', dur: 87, colors: ['0xf06292', '0x7986cb', '0x4fc3f7', '0xba68c8'], speed: 0.015 },
  { file: 'logo', title: 'COOP · Logo Reveal', dur: 20, colors: ['0x101820', '0x37474f', '0x548aff', '0x101820'], speed: 0.03 },
  { file: 'led', title: 'LED Pattern A', dur: 30, colors: ['0xff1744', '0x2979ff', '0x00e676', '0xffea00'], speed: 0.05 },
  { file: 'ocean', title: 'Scene 03 – Ocean', dur: 64, colors: ['0x01579b', '0x4fc3f7', '0x006064', '0xb2ebf2'], speed: 0.012 },
]

function ff(args: string[]) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + args.join(' '))
}

for (const v of videos) {
  const dst = `${out}/${v.file}.webm`
  if (existsSync(dst)) continue
  const grad = `gradients=s=1280x720:r=25:d=${v.dur}:speed=${v.speed}:n=4:` +
    v.colors.map((c, i) => `c${i}=${c}`).join(':')
  const text = [
    `drawtext=fontfile=${font}:text='${v.title}':fontcolor=white@0.85:fontsize=54:x=(w-tw)/2:y=h/2-60:shadowcolor=black@0.4:shadowx=2:shadowy=2`,
    // frame timecode HH:MM:SS:FF (25 fps), like the app's timecodes
    `drawtext=fontfile=${font}:timecode='00\\:00\\:00\\:00':rate=25:fontcolor=white@0.9:fontsize=40:x=(w-tw)/2:y=h/2+10`,
    // moving bar so motion/seek is obvious during usability tests
    `drawbox=x='mod(t*160\\,w)':y=h-24:w=80:h=8:color=white@0.7:t=fill`,
  ].join(',')
  ff(['-f', 'lavfi', '-i', grad, '-vf', text, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '42',
    '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-pix_fmt', 'yuv420p', dst])
  console.log('wrote', dst)
}

const audio = [
  { file: 'ambient', dur: 90, expr: 'sine=f=110:d=90' },
  { file: 'applause', dur: 12, expr: 'anoisesrc=d=12:c=pink:a=0.3' },
]
for (const a of audio) {
  const dst = `${out}/${a.file}.webm`
  if (existsSync(dst)) continue
  ff(['-f', 'lavfi', '-i', a.expr, '-af', 'tremolo=f=0.5:d=0.6,volume=0.5', '-c:a', 'libopus', '-b:a', '48k', dst])
  console.log('wrote', dst)
}

if (!existsSync(`${out}/logo-still.png`)) {
  ff(['-f', 'lavfi', '-i', 'gradients=s=1280x720:n=3:c0=0x548aff:c1=0xa178ff:c2=0x2ec4a6:d=1', '-vf',
    `drawtext=fontfile=${font}:text='COOP':fontcolor=white:fontsize=160:x=(w-tw)/2:y=(h-th)/2`, '-frames:v', '1', `${out}/logo-still.png`])
  console.log('wrote logo-still.png')
}
