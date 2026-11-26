import { computed, markRaw, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import {
  AckStatus,
  FrameType,
  ViewerInfoStatus,
  UNUSED_VIEWER_ID,
  encodeReadViewer,
  encodeReadMetadata,
  encodeResetViewer,
  encodeSelectChannels,
  encodeSetViewer,
} from '@/protocol/pidProtocol'
import type {
  AckFrame,
  MonitorFrame,
  ViewerInfoFrame,
  ViewerMetadataFrame,
  ReceivedFrame,
  ViewerParameters,
  ViewerParameterNames,
} from '@/protocol/pidProtocol'
import { PidSerialTransport } from '@/services/pidSerialTransport'
import { PidTestDataSource } from '@/services/pidTestDataSource'
import type { PidTestSample } from '@/services/pidTestDataSource'
import { useDebugLogStore } from '@/stores/debugLog'

export type ConnectionStatus =
  'unsupported' | 'disconnected' | 'connecting' | 'discovering' | 'connected' | 'error'

export type ViewerInstance = {
  id: number
  name: string
  parameterNames: ViewerParameterNames
  parameters: ViewerParameters
  resetState: 'idle' | 'pending' | 'confirmed' | 'unknown'
  ref: number
  measure: number
}

export type MonitorSample = {
  timestamp: number
  ref: number
  measure: number
}

export type MonitorChannel = {
  id: number
  viewerId: number
  samples: MonitorSample[]
  revision: number
}

type FrameWaiter = {
  predicate: (frame: ReceivedFrame) => boolean
  resolve: (frame: ReceivedFrame) => void
  reject: (error: Error) => void
  timer: number
}

export const minimumHistoryDurationMs = 1000
export const maximumHistoryDurationMs = 60 * 60_000
export const defaultHistoryDurationMs = 10 * 60_000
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

function createEmptyChannels(): MonitorChannel[] {
  return Array.from({ length: 4 }, (_, id) => ({
    id,
    viewerId: UNUSED_VIEWER_ID,
    samples: [],
    revision: 0,
  }))
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function loadHistoryDuration() {
  if (typeof localStorage === 'undefined') return defaultHistoryDurationMs
  const value = Number(localStorage.getItem(historyDurationStorageKey))
  return Number.isFinite(value)
    ? Math.min(maximumHistoryDurationMs, Math.max(minimumHistoryDurationMs, Math.round(value)))
    : defaultHistoryDurationMs
}

function ackError(status: AckStatus) {
  const messages: Record<AckStatus, string> = {
    [AckStatus.Ok]: '操作成功',
    [AckStatus.ViewerNotFound]: 'Viewer 实例不存在',
    [AckStatus.InvalidParameter]: '参数非法',
    [AckStatus.InvalidChannel]: '通道配置非法',
  }
  return new Error(messages[status] ?? `未知 ACK 状态：${status}`)
}

export const usePidStore = defineStore('pid', () => {
  const supported = typeof navigator !== 'undefined' && PidSerialTransport.isSupported()
  const connectionStatus = ref<ConnectionStatus>(supported ? 'disconnected' : 'unsupported')
  const errorMessage = ref('')
  const instances = ref<ViewerInstance[]>([])
  const channels = shallowRef<MonitorChannel[]>(createEmptyChannels())
  const lastTimestamp = ref(0)
  const historyDurationMs = ref(loadHistoryDuration())
  const testMode = ref(false)
  const requestPending = ref(false)
  const waiters: FrameWaiter[] = []
  const pendingMonitorFrames: MonitorFrame[] = []
  const pendingTestSamples: PidTestSample[] = []
  let transport: PidSerialTransport | undefined
  let testDataSource: PidTestDataSource | undefined
  let monitorFlushTimer: number | undefined
  let testFlushTimer: number | undefined
  let pendingChannels: readonly number[] | undefined
  let connectionGeneration = 0

  const connected = computed(() => connectionStatus.value === 'connected')
  const busy = computed(
    () => connectionStatus.value === 'connecting' || connectionStatus.value === 'discovering',
  )

  function upsertInstance(pid: ViewerInstance) {
    const index = instances.value.findIndex((item) => item.id === pid.id)
    if (index === -1) instances.value.push(pid)
    else instances.value[index] = pid
    instances.value.sort((left, right) => left.id - right.id)
  }

  function updateInstanceValues(viewerId: number, refValue: number, measure: number) {
    const index = instances.value.findIndex((item) => item.id === viewerId)
    if (index === -1) return
    instances.value[index] = { ...instances.value[index], ref: refValue, measure }
  }

  function trimSamples(samples: MonitorSample[], latestTimestamp: number, force = false) {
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

      let viewerId = previous.viewerId
      let samples = previous.samples
      let changed = false

      for (const frame of frames) {
        const incoming = frame.channels[index]
        if (!incoming) continue

        if (incoming.viewerId === UNUSED_VIEWER_ID) {
          if (viewerId !== UNUSED_VIEWER_ID || samples.length > 0) {
            viewerId = UNUSED_VIEWER_ID
            samples = []
            changed = true
          }
          continue
        }

        if (viewerId !== incoming.viewerId) {
          viewerId = incoming.viewerId
          samples = []
        }

        samples.push({
          timestamp: frame.timestamp,
          ref: incoming.ref,
          measure: incoming.measure,
        })
        latestValues.set(incoming.viewerId, { ref: incoming.ref, measure: incoming.measure })
        changed = true
      }

      if (!changed) continue
      trimSamples(samples, frames.at(-1)?.timestamp ?? lastTimestamp.value)
      nextChannels[index] = {
        id: previous.id,
        viewerId,
        samples,
        revision: previous.revision + 1,
      }
    }

    channels.value = nextChannels
    lastTimestamp.value = frames.at(-1)?.timestamp ?? lastTimestamp.value
    for (const [viewerId, values] of latestValues) {
      updateInstanceValues(viewerId, values.ref, values.measure)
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
    updateInstanceValues(0, incoming.at(-1)?.ref ?? 0, incoming.at(-1)?.measure ?? 0)
  }

  function handleTestSample(sample: PidTestSample) {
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
      instances.value = []
      channels.value = createEmptyChannels()
      lastTimestamp.value = 0
      return true
    }

    instances.value = [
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
    channels.value[0] = { id: 0, viewerId: 0, samples: [], revision: 1 }
    lastTimestamp.value = 0
    testDataSource = markRaw(new PidTestDataSource({ onSample: handleTestSample }))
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
          viewerId: pendingChannels?.[index] ?? UNUSED_VIEWER_ID,
          samples: [],
          revision: channel.revision + 1,
        }))
      }
      if (
        (frame.commandType === FrameType.SetViewer ||
          frame.commandType === FrameType.ResetViewer) &&
        (frame.status === AckStatus.Ok || frame.status === AckStatus.InvalidParameter)
      ) {
        const current = getInstance(frame.viewerId)
        if (current) {
          upsertInstance({
            ...current,
            parameters: frame.parameters,
            resetState:
              frame.commandType === FrameType.ResetViewer ? 'confirmed' : current.resetState,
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
    throw lastError ?? new Error('读取 Viewer 失败')
  }

  async function readViewer(viewerId: number) {
    const generation = connectionGeneration
    const response = await readFrame(
      encodeReadViewer(viewerId),
      (frame): frame is ViewerInfoFrame =>
        frame.type === FrameType.ViewerInfo && frame.viewerId === viewerId,
    )
    if (generation !== connectionGeneration) throw new Error('串口连接已变更')
    if (response.status === ViewerInfoStatus.NotFound) throw new Error('Viewer 实例不存在')
    if (response.status !== ViewerInfoStatus.Ok)
      throw new Error(`未知 VIEWER_INFO 状态：${response.status}`)
    const current = getInstance(viewerId)
    if (current) upsertInstance({ ...current, parameters: response.parameters })
    return response
  }

  async function discoverViewerInstances() {
    const generation = connectionGeneration
    const discovered: ViewerInstance[] = []
    for (let viewerId = 0; viewerId < UNUSED_VIEWER_ID; viewerId += 1) {
      const metadata = await readFrame(
        encodeReadMetadata(viewerId),
        (frame): frame is ViewerMetadataFrame =>
          frame.type === FrameType.ViewerMetadata && frame.viewerId === viewerId,
      )
      if (metadata.status === ViewerInfoStatus.NotFound) break
      if (metadata.status !== ViewerInfoStatus.Ok)
        throw new Error(`未知 VIEWER_METADATA 状态：${metadata.status}`)
      const response = await readViewer(viewerId)
      const current = getInstance(viewerId)
      discovered.push({
        id: viewerId,
        name: metadata.name,
        parameterNames: metadata.parameterNames,
        parameters: response.parameters,
        resetState: current?.resetState ?? 'idle',
        ref: current?.ref ?? 0,
        measure: current?.measure ?? 0,
      })
    }
    if (generation !== connectionGeneration) throw new Error('串口连接已变更')
    instances.value = discovered
  }

  async function refreshViewerParameters(viewerId: number) {
    if (!connected.value) throw new Error('串口尚未连接')
    return readViewer(viewerId)
  }

  async function selectChannels(viewerIds: readonly number[]) {
    const bytes = encodeSelectChannels(viewerIds)
    if (requestPending.value) throw new Error('正在等待下位机响应，请稍后重试')
    const selection = [...viewerIds]
    pendingChannels = selection
    try {
      const response = await sendAndWait(
        bytes,
        (frame): frame is AckFrame =>
          frame.type === FrameType.Ack &&
          frame.commandType === FrameType.SelectChannels &&
          frame.viewerId === UNUSED_VIEWER_ID,
      )
      if (response.status !== AckStatus.Ok) throw ackError(response.status)
    } finally {
      if (pendingChannels === selection) pendingChannels = undefined
    }
  }

  async function setViewer(viewerId: number, parameters: readonly number[]) {
    if (!connected.value) throw new Error('串口尚未连接')
    try {
      const response = await sendAndWait(
        encodeSetViewer(viewerId, parameters),
        (frame): frame is AckFrame =>
          frame.type === FrameType.Ack &&
          frame.commandType === FrameType.SetViewer &&
          frame.viewerId === viewerId,
      )
      if (response.status !== AckStatus.Ok) throw ackError(response.status)
      return response
    } catch (error) {
      if (error instanceof ResponseTimeoutError && connected.value) {
        await refreshViewerParameters(viewerId).catch(() => undefined)
      }
      throw error
    }
  }

  async function resetViewer(viewerId: number) {
    if (!connected.value) throw new Error('串口尚未连接')
    if (requestPending.value) throw new Error('正在等待下位机响应，请稍后重试')
    const current = getInstance(viewerId)
    if (!current) throw new Error('Viewer 实例不存在')
    const generation = connectionGeneration
    upsertInstance({ ...current, resetState: 'pending' })
    let response: AckFrame
    try {
      response = await sendAndWait(
        encodeResetViewer(viewerId),
        (frame): frame is AckFrame =>
          frame.type === FrameType.Ack &&
          frame.commandType === FrameType.ResetViewer &&
          frame.viewerId === viewerId,
      )
    } catch (error) {
      const instance = getInstance(viewerId)
      if (instance && generation === connectionGeneration)
        upsertInstance({ ...instance, resetState: 'unknown' })
      throw new Error(`重置执行结果未知：${asError(error).message}`)
    }
    if (response.status !== AckStatus.Ok) {
      const instance = getInstance(viewerId)
      if (instance && generation === connectionGeneration)
        upsertInstance({ ...instance, resetState: 'idle' })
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
    instances.value = []
    channels.value = createEmptyChannels()
    lastTimestamp.value = 0
    const peer = markRaw(
      new PidSerialTransport({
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
      await discoverViewerInstances()
      const viewerIds = instances.value.slice(0, 4).map((instance) => instance.id)
      while (viewerIds.length < 4) viewerIds.push(UNUSED_VIEWER_ID)
      await selectChannels(viewerIds)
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
    instances.value = instances.value.map((instance) =>
      instance.resetState === 'pending' ? { ...instance, resetState: 'unknown' } : instance,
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

  function getInstance(viewerId: number) {
    return instances.value.find((pid) => pid.id === viewerId)
  }

  return {
    connectionStatus,
    errorMessage,
    instances,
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
    discoverViewerInstances,
    refreshViewerParameters,
    selectChannels,
    setViewer,
    resetViewer,
    getInstance,
  }
})
