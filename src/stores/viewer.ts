import type * as viewer from '@/viewer'
import { computed, markRaw, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import {
  AckStatus,
  FrameType,
  ObjectInfoStatus,
  UNUSED_OBJECT_ID,
  encodeReadObject,
  encodeReadMetadata,
  encodeResetObject,
  encodeSelectChannels,
  encodeSetObject,
} from '@/protocol/viewerProtocol'
import type {
  AckFrame,
  MonitorFrame,
  ObjectInfoFrame,
  ObjectMetadataFrame,
  ReceivedFrame,
} from '@/protocol/viewerProtocol'
import { ViewerSerialTransport } from '@/services/viewerSerialTransport'
import { ViewerTestDataSource } from '@/services/viewerTestDataSource'
import { useDebugLogStore } from '@/stores/debugLog'

export type ConnectionStatus =
  'unsupported' | 'disconnected' | 'connecting' | 'discovering' | 'connected' | 'error'

type FrameWaiter = {
  predicate: (frame: ReceivedFrame) => boolean
  resolve: (frame: ReceivedFrame) => void
  reject: (error: Error) => void
  timer: number
}

export const minimumHistoryDurationMs = 1000
export const maximumHistoryDurationMs = 60 * 60_000
export const defaultHistoryDurationMs = 15_000 * 60
const historyDurationStorageKey = 'pid-viewer.history-duration-ms'
const historyTrimMarginMs = 5000
const monitorFlushIntervalMs = 50
const responseTimeoutMs = 800
const maxReadRetries = 3

class ResponseTimeoutError extends Error {
  constructor() {
    super('等待下位机响应超时')
    this.name = 'ResponseTimeoutError'
  }
}

function createEmptyChannels(): viewer.Channel[] {
  return Array.from({ length: 4 }, (_, id) => ({
    id,
    objectId: UNUSED_OBJECT_ID,
    samples: [],
    revision: 0,
  }))
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function loadHistoryDuration() {
  if (typeof localStorage === 'undefined') return defaultHistoryDurationMs
  const stored = localStorage.getItem(historyDurationStorageKey)
  if (stored === null) return defaultHistoryDurationMs
  const value = Number(stored)
  return Number.isFinite(value)
    ? Math.min(maximumHistoryDurationMs, Math.max(minimumHistoryDurationMs, Math.round(value)))
    : defaultHistoryDurationMs
}

function ackError(status: AckStatus) {
  const messages: Record<AckStatus, string> = {
    [AckStatus.Ok]: '操作成功',
    [AckStatus.ObjectNotFound]: '监视对象不存在',
    [AckStatus.InvalidParameter]: '参数非法',
    [AckStatus.InvalidChannel]: '通道配置非法',
  }
  return new Error(messages[status] ?? `未知 ACK 状态：${status}`)
}

export const useViewerStore = defineStore('pid', () => {
  const supported = typeof navigator !== 'undefined' && ViewerSerialTransport.isSupported()
  const connectionStatus = ref<ConnectionStatus>(supported ? 'disconnected' : 'unsupported')
  const errorMessage = ref('')
  const objects = ref<viewer.Object[]>([])
  const channels = shallowRef<viewer.Channel[]>(createEmptyChannels())
  const lastTimestamp = ref(0)
  const historyDurationMs = ref(loadHistoryDuration())
  const testMode = ref(false)
  const requestPending = ref(false)
  const waiters: FrameWaiter[] = []
  const pendingMonitorFrames: MonitorFrame[] = []
  const pendingTestSamples: viewer.Sample[] = []
  let transport: ViewerSerialTransport | undefined
  let testDataSource: ViewerTestDataSource | undefined
  let monitorFlushTimer: number | undefined
  let testFlushTimer: number | undefined
  let pendingChannels: readonly number[] | undefined
  let connectionGeneration = 0

  const connected = computed(() => connectionStatus.value === 'connected')
  const busy = computed(
    () => connectionStatus.value === 'connecting' || connectionStatus.value === 'discovering',
  )

  function upsertObject(object: viewer.Object) {
    const index = objects.value.findIndex((item) => item.id === object.id)
    if (index === -1) objects.value.push(object)
    else objects.value[index] = object
    objects.value.sort((left, right) => left.id - right.id)
  }

  function updateObjectValues(objectId: number, refValue: number, measure: number) {
    const index = objects.value.findIndex((item) => item.id === objectId)
    if (index === -1) return
    objects.value[index] = { ...objects.value[index], ref: refValue, measure }
  }

  function trimSamples(samples: viewer.Sample[], latestTimestamp: number, force = false) {
    const cutoff = latestTimestamp - historyDurationMs.value
    const firstTimestamp = samples[0]?.timestamp
    if (
      firstTimestamp === undefined ||
      (!force && firstTimestamp >= cutoff - historyTrimMarginMs)
    ) {
      return false
    }

    let low = 0
    let high = samples.length
    while (low < high) {
      const middle = (low + high) >>> 1
      const sample = samples[middle]
      if (sample && sample.timestamp < cutoff) low = middle + 1
      else high = middle
    }
    if (low === 0) return false
    samples.splice(0, low)
    return true
  }

  function flushMonitorFrames() {
    monitorFlushTimer = undefined
    if (pendingMonitorFrames.length === 0) return

    const frames = pendingMonitorFrames.splice(0)
    const nextChannels = channels.value.slice()
    const latestValues = new Map<number, { ref: number; measure: number }>()

    for (let index = 0; index < nextChannels.length; index += 1) {
      const previous = nextChannels[index]
      if (!previous) continue

      let objectId = previous.objectId
      let samples = previous.samples
      let changed = false

      for (const frame of frames) {
        const incoming = frame.channels[index]
        if (!incoming) continue

        if (incoming.objectId === UNUSED_OBJECT_ID) {
          if (objectId !== UNUSED_OBJECT_ID || samples.length > 0) {
            objectId = UNUSED_OBJECT_ID
            samples = []
            changed = true
          }
          continue
        }

        if (objectId !== incoming.objectId) {
          objectId = incoming.objectId
          samples = []
        }

        samples.push({
          timestamp: frame.timestamp,
          ref: incoming.ref,
          measure: incoming.measure,
        })
        latestValues.set(incoming.objectId, { ref: incoming.ref, measure: incoming.measure })
        changed = true
      }

      if (!changed) continue
      trimSamples(samples, frames.at(-1)?.timestamp ?? lastTimestamp.value)
      nextChannels[index] = {
        id: previous.id,
        objectId,
        samples,
        revision: previous.revision + 1,
      }
    }

    channels.value = nextChannels
    lastTimestamp.value = frames.at(-1)?.timestamp ?? lastTimestamp.value
    for (const [objectId, values] of latestValues) {
      updateObjectValues(objectId, values.ref, values.measure)
    }
  }

  function scheduleMonitorFlush() {
    if (monitorFlushTimer !== undefined) return
    monitorFlushTimer = window.setTimeout(flushMonitorFrames, monitorFlushIntervalMs)
  }

  function clearPendingMonitorFrames() {
    if (monitorFlushTimer !== undefined) window.clearTimeout(monitorFlushTimer)
    monitorFlushTimer = undefined
    pendingMonitorFrames.length = 0
  }

  function flushTestSamples() {
    testFlushTimer = undefined
    if (!testMode.value || pendingTestSamples.length === 0) return

    const incoming = pendingTestSamples.splice(0)
    const channel = channels.value[0]
    if (!channel) return

    const samples = channel.samples
    samples.push(...incoming)
    const latest = incoming.at(-1)?.timestamp ?? lastTimestamp.value
    trimSamples(samples, latest)
    channels.value = [
      { ...channel, samples, revision: channel.revision + 1 },
      ...channels.value.slice(1),
    ]
    lastTimestamp.value = latest
    updateObjectValues(0, incoming.at(-1)?.ref ?? 0, incoming.at(-1)?.measure ?? 0)
  }

  function handleTestSample(sample: viewer.Sample) {
    if (!testMode.value) return
    pendingTestSamples.push(sample)
    if (testFlushTimer !== undefined) return
    testFlushTimer = window.setTimeout(flushTestSamples, monitorFlushIntervalMs)
  }

  function clearPendingTestSamples() {
    if (testFlushTimer !== undefined) window.clearTimeout(testFlushTimer)
    testFlushTimer = undefined
    pendingTestSamples.length = 0
  }

  function setHistoryDurationMs(duration: number) {
    const normalized = Math.min(
      maximumHistoryDurationMs,
      Math.max(minimumHistoryDurationMs, Math.round(duration)),
    )
    historyDurationMs.value = normalized
    localStorage.setItem(historyDurationStorageKey, String(normalized))

    channels.value = channels.value.map((channel) => {
      if (!trimSamples(channel.samples, channel.samples.at(-1)?.timestamp ?? 0, true))
        return channel
      return { ...channel, revision: channel.revision + 1 }
    })
  }

  function setTestMode(enabled: boolean) {
    if (enabled === testMode.value) return true
    if (enabled && (connected.value || busy.value)) return false

    clearPendingTestSamples()
    testDataSource?.stop()
    testDataSource = undefined
    testMode.value = enabled

    if (!enabled) {
      objects.value = []
      channels.value = createEmptyChannels()
      lastTimestamp.value = 0
      return true
    }

    objects.value = [
      {
        id: 0,
        name: '测试信号',
        parameterNames: ['', '', '', '', ''],
        parameters: [0, 0, 0, 0, 0],
        resetState: 'idle',
        ref: 0,
        measure: 0,
      },
    ]
    channels.value = createEmptyChannels()
    channels.value[0] = { id: 0, objectId: 0, samples: [], revision: 1 }
    lastTimestamp.value = 0
    testDataSource = markRaw(new ViewerTestDataSource({ onSample: handleTestSample }))
    testDataSource.start()
    return true
  }

  function handleFrame(frame: ReceivedFrame) {
    if (frame.type === FrameType.Monitor) {
      pendingMonitorFrames.push(frame)
      scheduleMonitorFlush()
    }

    const matchesRequest = waiters.some((waiter) => waiter.predicate(frame))
    if (matchesRequest && frame.type === FrameType.Ack) {
      if (
        frame.commandType === FrameType.SelectChannels &&
        frame.status === AckStatus.Ok &&
        pendingChannels
      ) {
        clearPendingMonitorFrames()
        lastTimestamp.value = 0
        channels.value = channels.value.map((channel, index) => ({
          ...channel,
          objectId: pendingChannels?.[index] ?? UNUSED_OBJECT_ID,
          samples: [],
          revision: channel.revision + 1,
        }))
      }
      if (
        (frame.commandType === FrameType.SetObject ||
          frame.commandType === FrameType.ResetObject) &&
        (frame.status === AckStatus.Ok || frame.status === AckStatus.InvalidParameter)
      ) {
        const current = getObject(frame.objectId)
        if (current) {
          upsertObject({
            ...current,
            parameters: frame.parameters,
            resetState:
              frame.commandType === FrameType.ResetObject ? 'confirmed' : current.resetState,
          })
        }
      }
    }

    for (const waiter of [...waiters]) {
      if (!waiter.predicate(frame)) continue
      window.clearTimeout(waiter.timer)
      waiters.splice(waiters.indexOf(waiter), 1)
      waiter.resolve(frame)
    }
  }

  function rejectWaiters(error: Error) {
    for (const waiter of waiters.splice(0)) {
      window.clearTimeout(waiter.timer)
      waiter.reject(error)
    }
  }

  function waitForFrame<T extends ReceivedFrame>(predicate: (frame: ReceivedFrame) => frame is T) {
    return new Promise<T>((resolve, reject) => {
      const waiter: FrameWaiter = {
        predicate,
        resolve: (frame) => resolve(frame as T),
        reject,
        timer: window.setTimeout(() => {
          const index = waiters.indexOf(waiter)
          if (index !== -1) waiters.splice(index, 1)
          reject(new ResponseTimeoutError())
        }, responseTimeoutMs),
      }
      waiters.push(waiter)
    })
  }

  async function sendAndWait<T extends ReceivedFrame>(
    bytes: Uint8Array,
    predicate: (frame: ReceivedFrame) => frame is T,
  ) {
    const peer = transport
    if (!peer) throw new Error('串口尚未连接')
    if (requestPending.value) throw new Error('正在等待下位机响应，请稍后重试')
    requestPending.value = true
    const response = waitForFrame(predicate)
    try {
      const [, frame] = await Promise.all([peer.send(bytes), response])
      return frame
    } catch (error) {
      const normalized = asError(error)
      if (transport === peer) rejectWaiters(normalized)
      throw normalized
    } finally {
      if (transport === peer) requestPending.value = false
    }
  }

  async function readFrame<T extends ReceivedFrame>(
    bytes: Uint8Array,
    predicate: (frame: ReceivedFrame) => frame is T,
  ) {
    const peer = transport
    let lastError: Error | undefined
    for (let attempt = 0; attempt < maxReadRetries; attempt += 1) {
      try {
        return await sendAndWait(bytes, predicate)
      } catch (error) {
        lastError = asError(error)
        if (!peer || peer !== transport || connectionStatus.value === 'error') throw lastError
      }
    }
    throw lastError ?? new Error('读取监视对象失败')
  }

  async function readObject(objectId: number) {
    const generation = connectionGeneration
    const response = await readFrame(
      encodeReadObject(objectId),
      (frame): frame is ObjectInfoFrame =>
        frame.type === FrameType.ObjectInfo && frame.objectId === objectId,
    )
    if (generation !== connectionGeneration) throw new Error('串口连接已变更')
    if (response.status === ObjectInfoStatus.NotFound) throw new Error('监视对象不存在')
    if (response.status !== ObjectInfoStatus.Ok)
      throw new Error(`未知 VIEWER_INFO 状态：${response.status}`)
    const current = getObject(objectId)
    if (current) upsertObject({ ...current, parameters: response.parameters })
    return response
  }

  async function discoverObjects() {
    const generation = connectionGeneration
    const discovered: viewer.Object[] = []
    for (let objectId = 0; objectId < UNUSED_OBJECT_ID; objectId += 1) {
      const metadata = await readFrame(
        encodeReadMetadata(objectId),
        (frame): frame is ObjectMetadataFrame =>
          frame.type === FrameType.ObjectMetadata && frame.objectId === objectId,
      )
      if (metadata.status === ObjectInfoStatus.NotFound) break
      if (metadata.status !== ObjectInfoStatus.Ok)
        throw new Error(`未知 VIEWER_METADATA 状态：${metadata.status}`)
      const response = await readObject(objectId)
      const current = getObject(objectId)
      discovered.push({
        id: objectId,
        name: metadata.name,
        parameterNames: metadata.parameterNames,
        parameters: response.parameters,
        resetState: current?.resetState ?? 'idle',
        ref: current?.ref ?? 0,
        measure: current?.measure ?? 0,
      })
    }
    if (generation !== connectionGeneration) throw new Error('串口连接已变更')
    objects.value = discovered
  }

  async function refreshObjectParameters(objectId: number) {
    if (!connected.value) throw new Error('串口尚未连接')
    return readObject(objectId)
  }

  async function selectChannels(objectIds: readonly number[]) {
    const bytes = encodeSelectChannels(objectIds)
    if (requestPending.value) throw new Error('正在等待下位机响应，请稍后重试')
    const selection = [...objectIds]
    pendingChannels = selection
    try {
      const response = await sendAndWait(
        bytes,
        (frame): frame is AckFrame =>
          frame.type === FrameType.Ack &&
          frame.commandType === FrameType.SelectChannels &&
          frame.objectId === UNUSED_OBJECT_ID,
      )
      if (response.status !== AckStatus.Ok) throw ackError(response.status)
    } finally {
      if (pendingChannels === selection) pendingChannels = undefined
    }
  }

  async function setObject(objectId: number, parameters: readonly number[]) {
    if (!connected.value) throw new Error('串口尚未连接')
    try {
      const response = await sendAndWait(
        encodeSetObject(objectId, parameters),
        (frame): frame is AckFrame =>
          frame.type === FrameType.Ack &&
          frame.commandType === FrameType.SetObject &&
          frame.objectId === objectId,
      )
      if (response.status !== AckStatus.Ok) throw ackError(response.status)
      return response
    } catch (error) {
      if (error instanceof ResponseTimeoutError && connected.value) {
        await refreshObjectParameters(objectId).catch(() => undefined)
      }
      throw error
    }
  }

  async function resetObject(objectId: number) {
    if (!connected.value) throw new Error('串口尚未连接')
    if (requestPending.value) throw new Error('正在等待下位机响应，请稍后重试')
    const current = getObject(objectId)
    if (!current) throw new Error('监视对象不存在')
    const generation = connectionGeneration
    upsertObject({ ...current, resetState: 'pending' })
    let response: AckFrame
    try {
      response = await sendAndWait(
        encodeResetObject(objectId),
        (frame): frame is AckFrame =>
          frame.type === FrameType.Ack &&
          frame.commandType === FrameType.ResetObject &&
          frame.objectId === objectId,
      )
    } catch (error) {
      const object = getObject(objectId)
      if (object && generation === connectionGeneration)
        upsertObject({ ...object, resetState: 'unknown' })
      throw new Error(`重置执行结果未知：${asError(error).message}`)
    }
    if (response.status !== AckStatus.Ok) {
      const object = getObject(objectId)
      if (object && generation === connectionGeneration)
        upsertObject({ ...object, resetState: 'idle' })
      throw ackError(response.status)
    }
    return response
  }

  async function connect() {
    if (!supported || busy.value || connected.value) return
    const generation = ++connectionGeneration
    const debugLog = useDebugLogStore()
    setTestMode(false)
    errorMessage.value = ''
    connectionStatus.value = 'connecting'
    const previous = transport
    transport = undefined
    await previous?.disconnect().catch(() => undefined)
    if (generation !== connectionGeneration) return

    clearPendingMonitorFrames()
    objects.value = []
    channels.value = createEmptyChannels()
    lastTimestamp.value = 0
    const peer = markRaw(
      new ViewerSerialTransport({
        onFrame: (frame) => {
          if (transport === peer) handleFrame(frame)
        },
        onLogs: (lines) => {
          if (transport !== peer) return
          const receivedAt = Date.now()
          debugLog.append(lines.map((text) => ({ receivedAt, text })))
        },
        onError: (error) => {
          if (transport !== peer) return
          errorMessage.value = error.message
          connectionStatus.value = 'error'
          rejectWaiters(error)
        },
        onDisconnect: () => {
          if (transport !== peer) return
          if (connectionStatus.value !== 'error') connectionStatus.value = 'disconnected'
          rejectWaiters(new Error('串口连接已断开'))
        },
      }),
    )
    transport = peer
    try {
      await peer.connect()
      if (generation !== connectionGeneration) return
      connectionStatus.value = 'discovering'
      await discoverObjects()
      const objectIds = objects.value.slice(0, 4).map((object) => object.id)
      while (objectIds.length < 4) objectIds.push(UNUSED_OBJECT_ID)
      await selectChannels(objectIds)
      if (generation === connectionGeneration) connectionStatus.value = 'connected'
    } catch (error) {
      if (generation !== connectionGeneration) return
      const normalized = asError(error)
      errorMessage.value = normalized.message
      connectionStatus.value = 'error'
      rejectWaiters(normalized)
      await peer.disconnect().catch(() => undefined)
      if (transport === peer) transport = undefined
    }
  }

  async function disconnect() {
    const generation = ++connectionGeneration
    clearPendingMonitorFrames()
    rejectWaiters(new Error('串口连接已断开'))
    pendingChannels = undefined
    requestPending.value = false
    objects.value = objects.value.map((object) =>
      object.resetState === 'pending' ? { ...object, resetState: 'unknown' } : object,
    )
    const peer = transport
    transport = undefined
    connectionStatus.value = supported ? 'disconnected' : 'unsupported'
    let disconnected = true
    await peer?.disconnect().catch((error) => {
      if (generation === connectionGeneration) errorMessage.value = asError(error).message
      disconnected = false
    })
    return disconnected
  }

  function getObject(objectId: number) {
    return objects.value.find((object) => object.id === objectId)
  }

  return {
    connectionStatus,
    errorMessage,
    objects,
    channels,
    lastTimestamp,
    historyDurationMs,
    testMode,
    requestPending,
    connected,
    busy,
    connect,
    disconnect,
    setHistoryDurationMs,
    setTestMode,
    discoverObjects,
    refreshObjectParameters,
    selectChannels,
    setObject,
    resetObject,
    getObject,
  }
})
