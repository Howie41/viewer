<script setup lang="ts">
import type * as viewer from '@/viewer'

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import * as echarts from 'echarts/core'
import {
  DataZoomComponent,
  GraphicComponent,
  GridComponent,
  LegendComponent,
  LegendScrollComponent,
  TooltipComponent,
} from 'echarts/components'
import { LineChart } from 'echarts/charts'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsCoreOption } from 'echarts/core'
import { UNUSED_OBJECT_ID } from '@/protocol/viewerProtocol'

import type { ViewerYAxisRange } from '@/stores/viewerMonitorPreferences'
import { buildSeriesData, findNearestSample, sliceChartSamples } from './viewerChartSamples'

echarts.use([
  DataZoomComponent,
  GraphicComponent,
  GridComponent,
  LegendComponent,
  LegendScrollComponent,
  TooltipComponent,
  LineChart,
  CanvasRenderer,
])

const props = withDefaults(
  defineProps<{
    channels: readonly viewer.Channel[]
    title: string
    subtitle?: string
    combined?: boolean
    paused?: boolean
    followRequest: number
    historyDurationMs: number
    timeWindowMs: number
    yAxisRange?: ViewerYAxisRange
  }>(),
  { subtitle: '', combined: false, paused: false, yAxisRange: undefined },
)

const emit = defineEmits<{ 'update:paused': [paused: boolean] }>()

const minimumTimeWindowMs = 100
const pointsPerPixel = 2
const viewportOverscanRatio = 2
const channelColors = ['primary', 'warning', 'success', 'chart-channel-4']
const valueKeys = ['ref', 'measure'] as const
type ValueKey = (typeof valueKeys)[number]

const theme = useTheme()
const chartElement = ref<HTMLDivElement>()
const followingLatest = ref(true)
const expanded = ref(false)
const visibleDurationMs = ref(props.timeWindowMs)
const activeChannels = computed(() =>
  props.channels.filter(({ objectId }) => objectId !== UNUSED_OBJECT_ID),
)
const active = computed(() => activeChannels.value.length > 0)
const isDark = computed(() => theme.global.current.value.dark)

let chart: echarts.ECharts | undefined
let resizeObserver: ResizeObserver | undefined
let resizeFrame: number | undefined
let dataZoomFrame: number | undefined
let pendingDataZoomEvent: unknown
const displayedSamples = new Map<number, viewer.Sample[]>()
let selectedSeries: Record<string, boolean> = {}
let historyStartTimestamp = 0
let latestTimestamp = 0
let viewStartTimestamp = 0
let viewEndTimestamp = 0

function syncData() {
  displayedSamples.clear()
  const ranges = activeChannels.value.flatMap((channel) => {
    const first = channel.samples[0]?.timestamp
    const last = channel.samples.at(-1)?.timestamp
    if (first === undefined || last === undefined) return []
    return [{ channel, start: Math.max(first, last - props.historyDurationMs), end: last }]
  })
  if (ranges.length === 0) {
    historyStartTimestamp = 0
    latestTimestamp = 0
    viewStartTimestamp = 0
    viewEndTimestamp = 1000
    return
  }

  historyStartTimestamp = Math.min(...ranges.map(({ start }) => start))
  latestTimestamp = Math.max(...ranges.map(({ end }) => end))
  visibleDurationMs.value = Math.max(minimumTimeWindowMs, visibleDurationMs.value)
  if (followingLatest.value) {
    viewEndTimestamp = latestTimestamp
  } else {
    const minimumViewEnd = Math.min(
      latestTimestamp,
      historyStartTimestamp + visibleDurationMs.value,
    )
    viewEndTimestamp = Math.min(Math.max(viewEndTimestamp, minimumViewEnd), latestTimestamp)
  }

  viewStartTimestamp = Math.max(historyStartTimestamp, viewEndTimestamp - visibleDurationMs.value)
  const overscanDuration = visibleDurationMs.value * viewportOverscanRatio
  for (const { channel, start, end } of ranges) {
    const bufferedStart = Math.max(start, viewStartTimestamp - overscanDuration)
    const bufferedEnd = Math.min(end, viewEndTimestamp + overscanDuration)
    if (bufferedStart <= bufferedEnd) {
      displayedSamples.set(
        channel.id,
        sliceChartSamples(channel.samples, bufferedStart, bufferedEnd),
      )
    }
  }
}

function seriesName(channelId: number, key: ValueKey) {
  return props.combined ? `通道 ${channelId} ${key}` : key
}

function seriesColor(channelId: number, key: ValueKey) {
  const colors = theme.global.current.value.colors
  return props.combined
    ? colors[channelColors[channelId] ?? 'primary']
    : key === 'ref'
      ? colors.primary
      : colors.success
}

function formatTooltip(params: unknown) {
  const entry = (Array.isArray(params) ? params[0] : params) as { axisValue?: number } | undefined
  const timestamp = Number(entry?.axisValue)
  if (!Number.isFinite(timestamp)) return ''

  const lines: string[] = []
  for (const [id, samples] of displayedSamples) {
    const sample = findNearestSample(samples, timestamp)
    if (!sample) continue
    if (
      props.combined &&
      (timestamp < samples[0]!.timestamp || timestamp > samples.at(-1)!.timestamp)
    ) {
      continue
    }
    for (const key of valueKeys) {
      const name = seriesName(id, key)
      if (selectedSeries[name] === false) continue
      const color = seriesColor(id, key)
      lines.push(
        `<span style="color:${color}">●</span> ${name}&nbsp;&nbsp;${sample[key].toFixed(2)}`,
      )
    }
  }

  return lines.length
    ? [`<strong>${timestamp.toLocaleString()} ms</strong>`, ...lines].join('<br>')
    : ''
}

function formatDuration(durationMs: number) {
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} s`
  return `${(durationMs / 60_000).toFixed(durationMs < 600_000 ? 1 : 0)} min`
}

function getSeriesOption() {
  const maxPoints = Math.max(200, Math.floor((chart?.getWidth() ?? 800) * pointsPerPixel))
  return activeChannels.value.flatMap(({ id }) =>
    valueKeys.map((key) => {
      const color = seriesColor(id, key)
      return {
        id: `${id}-${key}`,
        name: seriesName(id, key),
        type: 'line',
        showSymbol: false,
        lineStyle: {
          color,
          type: key === 'ref' ? 'dashed' : 'solid',
          width: key === 'ref' ? 1.5 : 2,
        },
        itemStyle: { color },
        animation: false,
        data: buildSeriesData(displayedSamples.get(id) ?? [], key, maxPoints),
      }
    }),
  )
}

function getChartOption(): EChartsCoreOption {
  const colors = theme.global.current.value.colors
  const fontFamily = chartElement.value
    ? getComputedStyle(chartElement.value).fontFamily
    : undefined
  const textColor = colors['on-surface']
  const axisColor = colors.secondary
  const splitLineColor = colors['chart-grid']
  const axisMinimum = historyStartTimestamp
  const axisMaximum = Math.max(latestTimestamp, viewEndTimestamp, axisMinimum + 1)

  return {
    animation: false,
    textStyle: { color: textColor, fontFamily },
    tooltip: {
      show: active.value,
      trigger: 'axis',
      backgroundColor: colors.surface,
      borderColor: splitLineColor,
      textStyle: { color: textColor, fontFamily },
      axisPointer: {
        type: 'cross',
        snap: true,
        lineStyle: { color: axisColor },
        crossStyle: { color: axisColor },
        label: {
          backgroundColor: colors['surface-variant'],
          color: colors['on-surface-variant'],
        },
      },
      formatter: formatTooltip,
      confine: true,
    },
    legend: {
      type: props.combined ? 'scroll' : 'plain',
      show: active.value,
      top: 0,
      right: 8,
      left: props.combined ? 8 : undefined,
      data: activeChannels.value.flatMap(({ id }) => valueKeys.map((key) => seriesName(id, key))),
      textStyle: { color: textColor },
      pageTextStyle: { color: textColor },
      pageIconColor: axisColor,
      pageIconInactiveColor: splitLineColor,
      inactiveColor: axisColor,
    },

    grid: { left: 52, right: 20, top: 40, bottom: 48 },
    dataZoom: active.value
      ? [
          {
            id: 'time-axis-zoom',
            type: 'inside',
            xAxisIndex: 0,
            filterMode: 'none',
            throttle: 16,
            zoomOnMouseWheel: true,
            moveOnMouseMove: true,
            moveOnMouseWheel: false,
            startValue: viewStartTimestamp,
            endValue: viewEndTimestamp,
            minValueSpan: minimumTimeWindowMs,
          },
        ]
      : [],
    xAxis: {
      type: 'value',
      name: 'Timestamp (ms)',
      nameTextStyle: { color: textColor },
      nameLocation: 'middle',
      nameGap: 30,
      min: active.value ? axisMinimum : 0,
      max: active.value ? axisMaximum : 1000,
      minInterval: 1,
      axisLabel: {
        color: textColor,
        formatter: (value: number) => Math.round(value).toLocaleString(),
      },
      axisLine: { lineStyle: { color: axisColor } },
      splitLine: { lineStyle: { color: splitLineColor } },
    },
    yAxis: {
      type: 'value',
      min: props.yAxisRange?.min ?? null,
      max: props.yAxisRange?.max ?? null,
      scale: !props.yAxisRange,
      axisLabel: {
        color: textColor,
        showMinLabel: props.yAxisRange ? true : null,
        showMaxLabel: props.yAxisRange ? true : null,
      },
      axisLine: { lineStyle: { color: axisColor } },
      splitLine: { lineStyle: { color: splitLineColor } },
    },
    graphic: active.value
      ? []
      : [
          {
            type: 'text',
            left: 'center',
            top: 'middle',
            style: {
              text: props.combined ? '四个通道均未绑定监视对象' : '未绑定监视对象',
              fill: textColor,
              fontSize: 14,
              fontFamily,
            },
          },
        ],
    series: getSeriesOption(),
  }
}

function renderChart() {
  chart?.setOption(getChartOption(), {
    lazyUpdate: true,
    replaceMerge: ['series', 'graphic', 'dataZoom'],
  })
}

function renderVisibleSeries() {
  chart?.setOption(
    { series: getSeriesOption() },
    {
      lazyUpdate: false,
      replaceMerge: ['series'],
    },
  )
}

function followLatest() {
  if (dataZoomFrame !== undefined) window.cancelAnimationFrame(dataZoomFrame)
  dataZoomFrame = undefined
  pendingDataZoomEvent = undefined
  followingLatest.value = true
  syncData()
  renderChart()
}

function togglePlayback() {
  if (props.paused || !followingLatest.value) {
    emit('update:paused', false)
    followLatest()
    return
  }
  emit('update:paused', true)
}

function handleLegendSelection(event: unknown) {
  selectedSeries = (event as { selected: Record<string, boolean> }).selected
}

function applyDataZoom(event: unknown) {
  const dataZoomEvent = event as {
    start?: number
    end?: number
    startValue?: number
    endValue?: number
    batch?: Array<{
      start?: number
      end?: number
      startValue?: number
      endValue?: number
    }>
  }
  const range = dataZoomEvent.batch?.[0] ?? dataZoomEvent
  const axisMinimum = historyStartTimestamp
  const axisMaximum = Math.max(latestTimestamp, viewEndTimestamp, axisMinimum + 1)
  const axisDuration = axisMaximum - axisMinimum
  const startValue = Math.round(
    typeof range.startValue === 'number'
      ? range.startValue
      : axisMinimum + ((range.start ?? 0) / 100) * axisDuration,
  )
  const endValue = Math.round(
    typeof range.endValue === 'number'
      ? range.endValue
      : axisMinimum + ((range.end ?? 100) / 100) * axisDuration,
  )

  const nextDuration = Math.round(
    Math.min(axisDuration, Math.max(minimumTimeWindowMs, endValue - startValue)),
  )
  const durationChanged =
    Math.abs(nextDuration - visibleDurationMs.value) > Math.max(2, visibleDurationMs.value * 0.005)

  if (followingLatest.value && durationChanged) {
    visibleDurationMs.value = nextDuration
    viewEndTimestamp = latestTimestamp
  } else {
    const atLatest = latestTimestamp - endValue <= Math.max(20, nextDuration * 0.01)
    visibleDurationMs.value = nextDuration
    followingLatest.value = atLatest
    viewEndTimestamp = atLatest ? latestTimestamp : endValue
  }

  syncData()
  renderVisibleSeries()
}

function handleDataZoom(event: unknown) {
  pendingDataZoomEvent = event
  if (dataZoomFrame !== undefined) return

  dataZoomFrame = window.requestAnimationFrame(() => {
    dataZoomFrame = undefined
    const latestEvent = pendingDataZoomEvent
    pendingDataZoomEvent = undefined
    applyDataZoom(latestEvent)
  })
}

function toggleExpanded() {
  expanded.value = !expanded.value
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && expanded.value) expanded.value = false
}

watch(
  () => props.channels,
  (channels, previous) => {
    const bindingChanged = channels.some(
      (channel, index) => channel.objectId !== previous[index]?.objectId,
    )
    if (bindingChanged && !props.combined) {
      followLatest()
    } else if (
      bindingChanged ||
      (followingLatest.value && channels.some((channel, index) => channel !== previous[index]))
    ) {
      syncData()
      renderChart()
    }
  },
)
watch(() => props.followRequest, followLatest)
syncData()

watch(
  () => props.timeWindowMs,
  (duration) => {
    visibleDurationMs.value = duration
    syncData()
    renderChart()
  },
)
watch(
  () => props.historyDurationMs,
  () => {
    syncData()
    renderChart()
  },
)
watch([isDark, () => props.yAxisRange], renderChart)

onMounted(async () => {
  await nextTick()
  if (!chartElement.value) return
  // 在线字体加载后刷新 Canvas，初始化时直接使用可用的回退字体。
  document.fonts.addEventListener('loadingdone', renderChart)

  chart = echarts.init(chartElement.value, undefined, {
    renderer: 'canvas',
    useDirtyRect: true,
  })
  chart.on('datazoom', handleDataZoom)
  chart.on('legendselectchanged', handleLegendSelection)
  resizeObserver = new ResizeObserver(() => {
    if (resizeFrame !== undefined) return
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = undefined
      chart?.resize()
      renderChart()
    })
  })
  resizeObserver.observe(chartElement.value)
  window.addEventListener('keydown', handleKeydown)
  renderChart()
})

onBeforeUnmount(() => {
  document.fonts.removeEventListener('loadingdone', renderChart)
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', handleKeydown)
  if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame)
  if (dataZoomFrame !== undefined) window.cancelAnimationFrame(dataZoomFrame)
  chart?.off('datazoom', handleDataZoom)
  chart?.off('legendselectchanged', handleLegendSelection)
  chart?.dispose()
})
</script>

<template>
  <div v-if="expanded" class="channel-chart-scrim" @click="expanded = false" />
  <v-card :class="{ 'channel-chart--expanded': expanded }">
    <v-card-title class="d-flex align-center">
      <span>{{ title }}</span>
      <v-spacer />
      <slot name="actions" />

      <v-btn
        :icon="expanded ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'"
        :aria-label="expanded ? '退出视口放大' : '放大到视口'"
        :title="expanded ? '退出视口放大' : '放大到视口'"
        size="small"
        variant="text"
        @click="toggleExpanded"
      />
      <v-btn
        v-if="!combined"
        :icon="paused || !followingLatest ? 'mdi-play' : 'mdi-pause'"
        :aria-label="paused || !followingLatest ? '回到最新数据并继续' : '暂停图表'"
        :title="paused || !followingLatest ? '回到最新数据并继续' : '暂停图表'"
        :disabled="!active"
        size="small"
        variant="text"
        @click="togglePlayback"
      />
    </v-card-title>
    <v-card-subtitle>
      {{ subtitle }}
      <template v-if="active">
        · 窗口 {{ formatDuration(visibleDurationMs) }} ·
        {{ paused ? '已暂停' : followingLatest ? '实时跟随' : '历史回看' }}
      </template>
    </v-card-subtitle>

    <v-card-text class="chart-body pa-2">
      <v-responsive
        class="chart-responsive"
        :aspect-ratio="expanded ? undefined : combined ? 16 / 6 : 16 / 7"
      >
        <div
          ref="chartElement"
          class="h-100 w-100"
          :aria-label="`${title}图表，可使用滚轮缩放时间轴并拖动平移`"
        />
      </v-responsive>
    </v-card-text>
  </v-card>
</template>

<style scoped>
.channel-chart-scrim {
  position: fixed;
  z-index: 2399;
  inset: 0;
  background: rgba(var(--v-theme-scrim), 0.55);
}

.channel-chart--expanded {
  position: fixed;
  z-index: 2400;
  inset: 12px;
  display: flex;
  flex-direction: column;
  height: auto;
}

.channel-chart--expanded .chart-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.channel-chart--expanded .chart-responsive {
  flex: 1;
  min-height: 0;
}
</style>
