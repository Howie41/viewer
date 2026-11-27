import type * as viewer from '@/viewer'
import { computed, ref, shallowReactive, watch } from 'vue'
import { UNUSED_OBJECT_ID } from '@/protocol/viewerProtocol'

export function useViewerMonitorPlayback(getChannels: () => readonly viewer.Channel[]) {
  const snapshots = shallowReactive(
    new Map<number, { source: viewer.Channel['samples']; channel: viewer.Channel }>(),
  )
  const followRequest = ref(0)
  const channels = computed(() =>
    getChannels().map((channel) => {
      const snapshot = getSnapshot(channel)
      return { channel, displayChannel: snapshot ?? channel, paused: snapshot !== undefined }
    }),
  )
  const hasActiveChannels = computed(() =>
    getChannels().some((channel) => channel.objectId !== UNUSED_OBJECT_ID),
  )

  function getSnapshot(channel: viewer.Channel) {
    const snapshot = snapshots.get(channel.id)
    if (snapshot?.source === channel.samples && snapshot.channel.objectId === channel.objectId) {
      return snapshot.channel
    }
  }

  function setPaused(channel: viewer.Channel, paused: boolean) {
    if (!paused) {
      snapshots.delete(channel.id)
    } else if (channel.objectId !== UNUSED_OBJECT_ID && !getSnapshot(channel)) {
      snapshots.set(channel.id, {
        source: channel.samples,
        channel: { ...channel, samples: channel.samples.slice() },
      })
    }
  }

  function pauseAll() {
    for (const channel of getChannels()) setPaused(channel, true)
  }

  function startAll() {
    snapshots.clear()
    followRequest.value += 1
  }

  watch(getChannels, (liveChannels) => {
    for (const channel of liveChannels) {
      if (!getSnapshot(channel)) snapshots.delete(channel.id)
    }
  })

  return { channels, hasActiveChannels, followRequest, setPaused, pauseAll, startAll }
}
