// Details dispatcher registry: selection kind → module component.
import { defineAsyncComponent, type Component } from 'vue'
import type { EntityKind } from '@/core/model'
const l = (f: () => Promise<{ default: Component }>) => defineAsyncComponent(f)
export const DETAILS: Partial<Record<EntityKind, Component>> = {
  asset: l(() => import('@/modules/media/DetailsAsset.vue')),
  clip: l(() => import('@/modules/timeline/DetailsClip.vue')),
  timeline: l(() => import('@/modules/timeline/DetailsTimeline.vue')),
  layer: l(() => import('@/modules/timeline/DetailsLayer.vue')),
  cue: l(() => import('@/modules/timeline/DetailsCue.vue')),
  playlist: l(() => import('@/modules/playlist/DetailsPlaylist.vue')),
  pc: l(() => import('@/modules/devices/DetailsPC.vue')),
  display: l(() => import('@/modules/devices/DetailsDisplay.vue')),
  region: l(() => import('@/modules/mapping/DetailsRegion.vue')),
  group: l(() => import('@/modules/mapping/DetailsGroup.vue')),
}
