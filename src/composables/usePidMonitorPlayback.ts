import { computed, ref, shallowReactive, watch } from 'vue'
import { UNUSED_VIEWER_ID } from '@/protocol/pidProtocol'
import type { MonitorChannel } from '@/stores/pid'

export function usePidMonitorPlayback(getChannels: () => readonly MonitorChannel[]) {
  const snapshots = shallowReactive(
    new Map<number, { source: MonitorChannel['samples']; channel: MonitorChannel }>(),
  )
  const followRequest = ref(0)
  const channels = computed(() =>
    getChannels().map((channel) => {
      const snapshot = getSnapshot(channel)
      return { channel, displayChannel: snapshot ?? channel, paused: snapshot !== undefined }
    }),
  )
  const hasActiveChannels = computed(() =>
    getChannels().some((channel) => channel.viewerId !== UNUSED_VIEWER_ID),
  )

  function getSnapshot(channel: MonitorChannel) {
    const snapshot = snapshots.get(channel.id)
    if (snapshot?.source === channel.samples && snapshot.channel.viewerId === channel.viewerId) {
      return snapshot.channel
    }
  }

  function setPaused(channel: MonitorChannel, paused: boolean) {
    if (!paused) {
      snapshots.delete(channel.id)
    } else if (channel.viewerId !== UNUSED_VIEWER_ID && !getSnapshot(channel)) {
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
