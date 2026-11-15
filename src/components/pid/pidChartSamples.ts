import type { MonitorSample } from '@/stores/pid'

function findWindowStart(samples: readonly MonitorSample[], minimumTimestamp: number) {
  let low = 0
  let high = samples.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const sample = samples[middle]
    if (sample && sample.timestamp < minimumTimestamp) low = middle + 1
    else high = middle
  }
  return low
}

function findWindowEnd(samples: readonly MonitorSample[], maximumTimestamp: number) {
  let low = 0
  let high = samples.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const sample = samples[middle]
    if (sample && sample.timestamp <= maximumTimestamp) low = middle + 1
    else high = middle
  }
  return low
}

export function sliceChartSamples(samples: readonly MonitorSample[], start: number, end: number) {
  return samples.slice(
    Math.max(0, findWindowStart(samples, start) - 1),
    Math.min(samples.length, findWindowEnd(samples, end) + 1),
  )
}

export function buildSeriesData(
  samples: readonly MonitorSample[],
  valueKey: 'ref' | 'measure',
  maxPoints: number,
) {
  if (samples.length <= maxPoints) {
    return samples.map((sample) => [sample.timestamp, sample[valueKey]])
  }

  const data: number[][] = []
  const bucketCount = Math.max(1, Math.floor((maxPoints - 2) / 2))
  const bucketSize = (samples.length - 2) / bucketCount
  data.push([samples[0]!.timestamp, samples[0]![valueKey]])

  for (let bucket = 0; bucket < bucketCount; bucket += 1) {
    const start = 1 + Math.floor(bucket * bucketSize)
    const end = Math.min(samples.length - 1, 1 + Math.floor((bucket + 1) * bucketSize))
    let minimumIndex = start
    let maximumIndex = start

    for (let index = start + 1; index < end; index += 1) {
      const sample = samples[index]!
      if (sample[valueKey] < samples[minimumIndex]![valueKey]) minimumIndex = index
      if (sample[valueKey] > samples[maximumIndex]![valueKey]) maximumIndex = index
    }

    for (const index of [minimumIndex, maximumIndex].sort((left, right) => left - right)) {
      const sample = samples[index]!
      if (sample.timestamp === data.at(-1)?.[0]) continue
      data.push([sample.timestamp, sample[valueKey]])
    }
  }

  const lastSample = samples.at(-1)!
  if (data.at(-1)?.[0] !== lastSample.timestamp) {
    data.push([lastSample.timestamp, lastSample[valueKey]])
  }
  return data
}

export function findNearestSample(samples: readonly MonitorSample[], timestamp: number) {
  if (samples.length === 0) return undefined
  const index = findWindowStart(samples, timestamp)
  const before = samples[Math.max(0, index - 1)]
  const after = samples[Math.min(samples.length - 1, index)]
  if (!before) return after
  if (!after) return before
  return timestamp - before.timestamp <= after.timestamp - timestamp ? before : after
}
