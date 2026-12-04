import { describe, expect, test } from 'bun:test'
import { seedProject } from '../../src/core/seed'
import type { AssetVersion, DistributionEntry, TranscodeJob } from '../../src/core/model'
import { addVersion, affectedClips, baseName, findPrevious, switchVersion } from '../../src/modules/media/replace'
import { queueOn, RATE, stepDistribution, stepJobs, syncSummary } from '../../src/modules/media/distribution'
import { fileKind } from '../../src/modules/media/ingest'

const v = (duration: number): Omit<AssetVersion, 'n'> => ({
  fileName: 'Intro_v4.mov', duration, width: 1920, height: 1080, fps: 25, codec: 'VP9', container: 'WEBM', sizeBytes: 1, path: 'x', playable: true, addedAt: 0,
})
const clip = (doc: ReturnType<typeof seedProject>, id: string) => doc.timelines.flatMap((t) => t.clips).find((c) => c.id === id)!

describe('UF2: new version with a different duration', () => {
  test('affected = once-mode clips playing the asset to its end', () => {
    const doc = seedProject()
    expect(affectedClips(doc, 'a_intro', 42, 47).map((x) => x.clip.id).sort()).toEqual(['c_intro', 'c_r2'])
    expect(affectedClips(doc, 'a_intro', 42, 42)).toEqual([])
    // loop clips are not tied to the asset length
    expect(affectedClips(doc, 'a_particles', 45, 30)).toEqual([])
  })

  test('shift: clip takes the new length, later clips on the same layer ripple', () => {
    const doc = seedProject()
    const n = addVersion(doc, 'a_intro', v(47), 'shift')
    expect(n).toBe(4)
    expect(doc.assets.find((a) => a.id === 'a_intro')!.currentVersion).toBe(4)
    expect(clip(doc, 'c_intro').out).toBe(47)
    expect(clip(doc, 'c_forest').start).toBe(47) // was 42, same layer l1
    expect(clip(doc, 'c_logo1').start).toBe(28) // other layer untouched
  })

  test('keep: positions stay, the clip is trimmed or extended up to the next clip', () => {
    const longer = seedProject()
    addVersion(longer, 'a_intro', v(47), 'keep')
    expect(clip(longer, 'c_forest').start).toBe(42)
    expect(clip(longer, 'c_intro').out).toBe(42) // no room: next clip starts at 42
    expect(clip(longer, 'c_r2').out).toBe(47) // last clip on its layer → extended

    const shorter = seedProject()
    addVersion(shorter, 'a_intro', v(30), 'keep')
    expect(clip(shorter, 'c_intro').out).toBe(30)
    expect(clip(shorter, 'c_forest').start).toBe(42) // gap is left
  })

  test('shorter + shift pulls later clips in; revert restores', () => {
    const doc = seedProject()
    addVersion(doc, 'a_intro', v(30), 'shift')
    expect(clip(doc, 'c_forest').start).toBe(30)
    switchVersion(doc, 'a_intro', 3, 'shift')
    expect(clip(doc, 'c_intro').out).toBe(42)
    expect(clip(doc, 'c_forest').start).toBe(42)
  })

  test('watch folder name matching', () => {
    expect(baseName('Intro_Black_Hall_v4.mov')).toBe('intro_black_hall')
    expect(findPrevious(seedProject().assets, 'Intro_Black_Hall_v4.mov')?.id).toBe('a_intro')
    expect(findPrevious(seedProject().assets, 'Something_new.mov')).toBeUndefined()
  })
})

describe('distribution & transcode simulation', () => {
  test('one copy per PC at a time, ~50 MB/s, offline → missing → resumes', () => {
    const status: Record<string, 'online' | 'offline'> = { a: 'online', b: 'offline' }
    const dist: Record<string, Record<string, DistributionEntry>> = {}
    queueOn(dist, 'x', ['a', 'b'], (p) => status[p])
    queueOn(dist, 'y', ['a'], (p) => status[p])
    expect(dist.x.b).toEqual({ state: 'missing', progress: 0, pendingWhenOnline: true })
    const size = () => RATE * 2 // 2 s each
    stepDistribution(dist, 1, size, (p) => status[p])
    expect(dist.x.a.state).toBe('distributing')
    expect(dist.x.a.progress).toBeCloseTo(0.5)
    expect(dist.y.a.state).toBe('queued')
    expect(stepDistribution(dist, 1, size, (p) => status[p])).toEqual(['x'])
    expect(syncSummary(dist.x)).toEqual({ state: 'missing', progress: 0, missing: 1 })
    status.b = 'online'
    stepDistribution(dist, 1, size, (p) => status[p])
    expect(dist.x.b.state).toBe('distributing')
    expect(syncSummary(dist.x)?.state).toBe('distributing')
  })

  test('transcode queue: one running job, ETA counts down, completes', () => {
    const job = (id: string, state: TranscodeJob['state']): TranscodeJob => ({ id, assetId: null, fileName: id, from: 'ProRes', to: 'HAP', progress: 0, state, etaSec: 2 })
    const jobs = [job('a', 'queued'), job('b', 'queued')]
    expect(stepJobs(jobs, 1)).toEqual([])
    expect(jobs[0].state).toBe('running')
    expect(jobs[0].progress).toBeCloseTo(0.5)
    expect(jobs[1].state).toBe('queued')
    expect(stepJobs(jobs, 1).map((j) => j.id)).toEqual(['a'])
    stepJobs(jobs, 1)
    expect(jobs[1].state).toBe('running')
  })

  test('only video, audio and image files are accepted', () => {
    expect(fileKind({ name: 'a.mov', type: '' })).toBe('media')
    expect(fileKind({ name: 'a.webm', type: 'video/webm' })).toBe('media')
    expect(fileKind({ name: 'a.png', type: 'image/png' })).toBe('image')
    expect(fileKind({ name: 'a.pdf', type: 'application/pdf' })).toBeNull()
  })
})
