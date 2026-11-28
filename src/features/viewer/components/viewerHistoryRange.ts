import type * as viewer from '@/viewer'

type Point = { timestamp: number; value: number }
type ChannelRange = {
  objectId: number
  last?: viewer.Sample
  minima: Point[]
  maxima: Point[]
  minHead: number
  maxHead: number
}

/** 增量维护保留历史的极值，避免每帧扫描全部历史采样。 */
export class ViewerHistoryRange {
  private channels = new Map<number, ChannelRange>()
  private duration = 0

  update(channels: readonly viewer.Channel[], duration: number) {
    if (this.duration !== duration) {
      this.channels.clear()
      this.duration = duration
    }
    const activeIds = new Set(channels.map((channel) => channel.id))
    for (const id of this.channels.keys()) if (!activeIds.has(id)) this.channels.delete(id)
    let min = Infinity
    let max = -Infinity
    for (const channel of channels) {
      const samples = channel.samples
      let state = this.channels.get(channel.id)
      let next = 0
      if (state && state.objectId === channel.objectId && state.last) {
        let low = 0
        let high = samples.length
        while (low < high) {
          const middle = (low + high) >>> 1
          if (samples[middle]!.timestamp < state.last.timestamp) low = middle + 1
          else high = middle
        }
        while (
          low < samples.length &&
          samples[low]!.timestamp === state.last.timestamp &&
          samples[low] !== state.last
        )
          low++
        if (samples[low] === state.last) next = low + 1
        else state = undefined
      } else state = undefined
      if (!state) {
        state = {
          objectId: channel.objectId,
          minima: [],
          maxima: [],
          minHead: 0,
          maxHead: 0,
        }
        this.channels.set(channel.id, state)
      }
      const cutoff = (samples.at(-1)?.timestamp ?? 0) - duration
      // 新建快照时直接跳过已超出保留范围的采样。
      while (next < samples.length && samples[next]!.timestamp < cutoff) next++
      for (; next < samples.length; next++) {
        const sample = samples[next]!
        const low = Math.min(sample.ref, sample.measure)
        const high = Math.max(sample.ref, sample.measure)
        while (state.minima.length > state.minHead && state.minima.at(-1)!.value >= low)
          state.minima.pop()
        while (state.maxima.length > state.maxHead && state.maxima.at(-1)!.value <= high)
          state.maxima.pop()
        state.minima.push({ timestamp: sample.timestamp, value: low })
        state.maxima.push({ timestamp: sample.timestamp, value: high })
      }
      state.last = samples.at(-1)
      const first = Math.max(samples[0]?.timestamp ?? cutoff, cutoff)
      while (state.minHead < state.minima.length && state.minima[state.minHead]!.timestamp < first)
        state.minHead++
      while (state.maxHead < state.maxima.length && state.maxima[state.maxHead]!.timestamp < first)
        state.maxHead++
      if (state.minHead > 1024 && state.minHead * 2 > state.minima.length) {
        state.minima.splice(0, state.minHead)
        state.minHead = 0
      }
      if (state.maxHead > 1024 && state.maxHead * 2 > state.maxima.length) {
        state.maxima.splice(0, state.maxHead)
        state.maxHead = 0
      }
      min = Math.min(min, state.minima[state.minHead]?.value ?? Infinity)
      max = Math.max(max, state.maxima[state.maxHead]?.value ?? -Infinity)
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -1, max: 1 }
    if (min === max) {
      const padding = Math.max(1, Math.abs(min) * 0.05)
      return { min: min - padding, max: max + padding }
    }
    return { min, max }
  }
}
