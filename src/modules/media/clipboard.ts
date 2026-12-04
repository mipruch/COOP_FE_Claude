// In-app clipboard for content: ⌘C on assets / playlist items, ⌘V in the Playlist pane.
// ponytail: not the OS clipboard – sources are project references, meaningless outside the app.
import { reactive } from 'vue'
import type { PlaylistItem, SourceRef } from '@/core/model'
export const clipboard = reactive<{ sources: SourceRef[]; items: Omit<PlaylistItem, 'id'>[] }>({ sources: [], items: [] })
