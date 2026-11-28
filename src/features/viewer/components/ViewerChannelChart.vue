<script setup lang="ts">
import type * as viewer from '@/viewer'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { UNUSED_OBJECT_ID } from '@/protocol/viewerProtocol'
import { ViewerHistoryRange } from './viewerHistoryRange'
import ViewerViewportScrollbar from './ViewerViewportScrollbar.vue'
import { buildSeriesData, findNearestSample, sliceChartSamples } from './viewerChartSamples'

const props = withDefaults(
  defineProps<{
    channels: readonly viewer.Channel[]
    title: string
    combined?: boolean
    fillHeight?: boolean
    paused?: boolean
    followRequest: number
    historyDurationMs: number
    timeWindowMs: number
  }>(),
  { combined: false, paused: false, fillHeight: false },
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
const viewportRange = ref({ min: 0, max: 0, start: 0, end: 0 })
const horizontalScrollbarInsets = ref({ start: 0, end: 0 })
const verticalRange = ref({ min: -1, max: 1, start: -1, end: 1 })
const minimumVerticalExtent = computed(() =>
  Math.max(
    (verticalRange.value.max - verticalRange.value.min) / 1_000_000,
    Number.EPSILON *
      Math.max(1, Math.abs(verticalRange.value.min), Math.abs(verticalRange.value.max)) *
      16,
  ),
)
const historyValueRange = new ViewerHistoryRange()
let followYMinimum = true
let followYMaximum = true
const activeChannels = computed(() =>
  props.channels.filter((channel) => channel.objectId !== UNUSED_OBJECT_ID),
)
const active = computed(() => activeChannels.value.length > 0)
const seriesDefinitions = computed(() =>
  activeChannels.value.flatMap(({ id }) =>
    valueKeys.map((key) => ({
      id,
      key,
      name: seriesName(id, key),
      color: seriesColor(id, key),
    })),
  ),
)
const tooltip = ref<{
  timestamp: number
  left: number
  top: number
  rows: { name: string; color: string; value: string }[]
}>()
let chart: uPlot | undefined
let chartSignature = ''
let resizeObserver: ResizeObserver | undefined
let renderFrame: number | undefined
let interaction: AbortController | undefined
let drag:
  | {
      pointerId: number
      x: number
      y: number
      end: number
      duration: number
      yMin: number
      yMax: number
      horizontal: boolean
      vertical: boolean
    }
  | undefined
const displayedSamples = new Map<number, viewer.Sample[]>()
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
    viewportRange.value = { min: 0, max: 0, start: 0, end: 0 }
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
  viewportRange.value = {
    min: historyStartTimestamp,
    max: latestTimestamp,
    start: viewStartTimestamp,
    end: viewEndTimestamp,
  }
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

function alignedData(): uPlot.AlignedData {
  const limit = Math.max(200, Math.floor((chartElement.value?.clientWidth ?? 800) * pointsPerPixel))
  const tables: uPlot.AlignedData[] = seriesDefinitions.value.map(({ id, key }) => {
    const points = buildSeriesData(displayedSamples.get(id) ?? [], key, limit)
    return [points.map((point) => point[0]!), points.map((point) => point[1]!)]
  })
  return tables.length ? uPlot.join(tables) : [[]]
}

function syncVerticalRange() {
  const { min, max } = historyValueRange.update(activeChannels.value, props.historyDurationMs)
  const minimumExtent = Math.max(
    (max - min) / 1_000_000,
    Number.EPSILON * Math.max(1, Math.abs(min), Math.abs(max)) * 16,
  )
  let start = followYMinimum
    ? min
    : Math.max(min, Math.min(verticalRange.value.start, max - minimumExtent))
  const end = followYMaximum
    ? max
    : Math.min(max, Math.max(verticalRange.value.end, start + minimumExtent))
  start = Math.max(min, Math.min(start, end - minimumExtent))
  verticalRange.value = { min, max, start, end }
}

function resizeVerticalViewport(start: number, end: number) {
  const { min, max } = verticalRange.value
  const extent = Math.min(max - min, Math.max(minimumVerticalExtent.value, end - start))
  start = Math.max(min, Math.min(start, max - extent))
  end = start + extent
  const tolerance = minimumVerticalExtent.value
  followYMinimum = start - min <= tolerance
  followYMaximum = max - end <= tolerance
  verticalRange.value = {
    min,
    max,
    start: followYMinimum ? min : start,
    end: followYMaximum ? max : end,
  }
  tooltip.value = undefined
  queueRender()
}

function scrollVerticalViewport(start: number) {
  resizeVerticalViewport(start, start + verticalRange.value.end - verticalRange.value.start)
}

function zoomVertical(event: WheelEvent, delta: number, over: HTMLElement) {
  const { min, max, start, end } = verticalRange.value
  const ratio = Math.max(
    0,
    Math.min(1, (over.getBoundingClientRect().bottom - event.clientY) / over.clientHeight),
  )
  const extent = Math.min(
    max - min,
    Math.max(
      minimumVerticalExtent.value,
      (end - start) * Math.exp(Math.max(-1, Math.min(1, delta * 0.002))),
    ),
  )
  const anchor = start + ratio * (end - start)
  const nextStart = Math.max(min, Math.min(anchor - ratio * extent, max - extent))
  resizeVerticalViewport(nextStart, nextStart + extent)
}

function updateTooltip(plot: uPlot) {
  const { left, top } = plot.cursor
  if (left == null || top == null || left < 0 || top < 0 || !active.value || drag) {
    tooltip.value = undefined
    return
  }
  const timestamp = Math.round(plot.posToVal(left, 'x'))
  const rows = seriesDefinitions.value.flatMap(({ id, key, name, color }) => {
    const samples = displayedSamples.get(id) ?? []
    if (
      props.combined &&
      (timestamp < (samples[0]?.timestamp ?? Infinity) ||
        timestamp > (samples.at(-1)?.timestamp ?? -Infinity))
    )
      return []
    const sample = findNearestSample(samples, timestamp)
    return sample ? [{ name, color: color ?? '', value: sample[key].toFixed(2) }] : []
  })
  if (!rows.length) {
    tooltip.value = undefined
    return
  }
  const over = plot.over.getBoundingClientRect()
  const container = chartElement.value!.getBoundingClientRect()
  tooltip.value = {
    timestamp,
    rows,
    left: Math.max(0, Math.min(left + over.left - container.left + 12, container.width - 220)),
    top: Math.max(
      0,
      Math.min(top + over.top - container.top + 12, container.height - 30 - rows.length * 20),
    ),
  }
}

function bindInteraction(plot: uPlot) {
  interaction = new AbortController()
  const { signal } = interaction
  const over = plot.over
  over.style.touchAction = 'none'
  over.addEventListener(
    'wheel',
    (event) => {
      if (!active.value) return
      event.preventDefault()
      const oldDuration = viewEndTimestamp - viewStartTimestamp
      const delta =
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? over.clientWidth : 1)
      if (event.shiftKey) {
        zoomVertical(event, delta, over)
        return
      }
      if (latestTimestamp <= historyStartTimestamp) return
      const duration = Math.min(
        latestTimestamp - historyStartTimestamp,
        Math.max(
          minimumTimeWindowMs,
          oldDuration * Math.exp(Math.max(-1, Math.min(1, delta * 0.002))),
        ),
      )
      const ratio = Math.max(
        0,
        Math.min(1, (event.clientX - over.getBoundingClientRect().left) / over.clientWidth),
      )
      visibleDurationMs.value = duration
      if (!followingLatest.value) {
        const anchor = viewStartTimestamp + ratio * oldDuration
        viewEndTimestamp = anchor + (1 - ratio) * duration
      }
      queueRender()
    },
    { passive: false, signal },
  )
  over.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !active.value) return
      drag = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        yMin: verticalRange.value.start,
        yMax: verticalRange.value.end,
        horizontal: false,
        vertical: false,
        end: viewEndTimestamp,
        duration: viewEndTimestamp - viewStartTimestamp,
      }
      over.setPointerCapture(event.pointerId)
      tooltip.value = undefined
    },
    { signal },
  )
  over.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return
      const movementX = event.clientX - drag.x
      const movementY = event.clientY - drag.y
      drag.horizontal ||= Math.abs(movementX) >= 2
      drag.vertical ||= Math.abs(movementY) >= 2
      if (drag.horizontal) {
        const end = drag.end - (movementX / over.clientWidth) * drag.duration
        followingLatest.value = end >= latestTimestamp - Math.max(20, drag.duration * 0.01)
        viewEndTimestamp = end
      }
      if (drag.vertical) {
        const span = drag.yMax - drag.yMin
        const start = drag.yMin + (movementY / over.clientHeight) * span
        resizeVerticalViewport(start, start + span)
      }
      if (drag.horizontal || drag.vertical) queueRender()
    },
    { signal },
  )
  const endDrag = () => {
    drag = undefined
  }
  over.addEventListener('pointerup', endDrag, { signal })
  over.addEventListener('pointercancel', endDrag, { signal })
  over.addEventListener('lostpointercapture', endDrag, { signal })
  over.addEventListener(
    'pointerleave',
    () => {
      tooltip.value = undefined
    },
    { signal },
  )
  over.addEventListener('dblclick', followLatest, { signal })
}

function renderChart() {
  const element = chartElement.value
  if (!element || element.clientWidth === 0 || element.clientHeight === 0) return
  syncData()
  syncVerticalRange()
  const colors = theme.global.current.value.colors
  const font = `12px ${getComputedStyle(element).fontFamily}`
  const signature = JSON.stringify([seriesDefinitions.value, colors, font])
  if (chart && signature !== chartSignature) {
    interaction?.abort()
    drag = undefined
    chart.destroy()
    chart = undefined
  }
  const data = alignedData()
  if (!chart) {
    chartSignature = signature
    chart = new uPlot(
      {
        width: element.clientWidth,
        height: element.clientHeight,
        padding: [10, 16, 0, 0],
        legend: { show: false },
        select: { show: false, left: 0, top: 0, width: 0, height: 0 },
        cursor: { drag: { x: false, y: false, setScale: false }, bind: { dblclick: () => null } },
        scales: { x: { time: false, auto: false }, y: { auto: false } },
        axes: [
          {
            font,
            stroke: colors['on-surface'],
            size: 32,
            values: (_plot, splits) => splits.map((value) => Math.round(value).toLocaleString()),
            grid: { stroke: colors['chart-grid'] },
            ticks: { stroke: colors.secondary },
          },
          {
            font,
            stroke: colors['on-surface'],
            size: 56,
            grid: { stroke: colors['chart-grid'] },
            ticks: { stroke: colors.secondary },
          },
        ],
        series: [
          {},
          ...seriesDefinitions.value.map(({ name, key, color }) => ({
            label: name,
            stroke: color,
            width: key === 'ref' ? 1.5 : 2,
            dash: key === 'ref' ? [6, 4] : [],
            spanGaps: true,
            points: { show: false },
          })),
        ],
        hooks: { setCursor: [updateTooltip] },
      },
      data,
      element,
    )
    bindInteraction(chart)
  } else if (chart.width !== element.clientWidth || chart.height !== element.clientHeight) {
    chart.setSize({ width: element.clientWidth, height: element.clientHeight })
  }
  chart.batch(() => {
    chart!.setData(data, false)
    chart!.setScale('x', {
      min: viewStartTimestamp,
      max: Math.max(viewStartTimestamp + 1, viewEndTimestamp),
    })
    chart!.setScale('y', { min: verticalRange.value.start, max: verticalRange.value.end })
  })
  const plotLeft = chart.bbox.left / uPlot.pxRatio
  const plotWidth = chart.bbox.width / uPlot.pxRatio
  const rowWidth = element.closest('.chart-plot-row')?.clientWidth ?? element.clientWidth
  horizontalScrollbarInsets.value = {
    start: Math.max(0, rowWidth - element.clientWidth + plotLeft),
    end: Math.max(0, chart.width - plotLeft - plotWidth),
  }
}

function queueRender() {
  if (renderFrame !== undefined) return
  renderFrame = requestAnimationFrame(() => {
    renderFrame = undefined
    renderChart()
  })
}
function scrollViewport(start: number) {
  const duration = viewportRange.value.end - viewportRange.value.start
  visibleDurationMs.value = duration
  viewEndTimestamp = start + duration
  followingLatest.value = latestTimestamp - viewEndTimestamp <= 1
  tooltip.value = undefined
  queueRender()
}
function resizeViewport(start: number, end: number) {
  visibleDurationMs.value = Math.max(minimumTimeWindowMs, end - start)
  viewEndTimestamp = end
  followingLatest.value = latestTimestamp - end <= 1
  tooltip.value = undefined
  queueRender()
}
function followLatest() {
  followingLatest.value = true
  queueRender()
}
function togglePlayback() {
  if (props.paused || !followingLatest.value) {
    emit('update:paused', false)
    followLatest()
  } else emit('update:paused', true)
}
function toggleExpanded() {
  expanded.value = !expanded.value
}
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') expanded.value = false
}
watch(
  () => props.channels,
  (channels, previous) => {
    const changed = channels.some(
      (channel, index) => channel.objectId !== previous[index]?.objectId,
    )
    if (changed) {
      followYMinimum = true
      followYMaximum = true
    }
    if (changed && !props.combined) followingLatest.value = true
    queueRender()
  },
)
watch(() => props.followRequest, followLatest)
watch(
  () => props.timeWindowMs,
  (duration) => {
    visibleDurationMs.value = duration
    queueRender()
  },
)
watch(() => props.historyDurationMs, queueRender)
watch(() => theme.global.current.value, queueRender)
onMounted(async () => {
  await nextTick()
  document.fonts.addEventListener('loadingdone', queueRender)
  window.addEventListener('keydown', handleKeydown)
  resizeObserver = new ResizeObserver(queueRender)
  if (chartElement.value) resizeObserver.observe(chartElement.value)
  renderChart()
})
onBeforeUnmount(() => {
  document.fonts.removeEventListener('loadingdone', queueRender)
  window.removeEventListener('keydown', handleKeydown)
  resizeObserver?.disconnect()
  interaction?.abort()
  if (renderFrame !== undefined) cancelAnimationFrame(renderFrame)
  chart?.destroy()
})
</script>

<template>
  <div v-if="expanded" class="channel-chart-scrim" @click="expanded = false" />
  <v-card :class="{ 'channel-chart--expanded': expanded, 'channel-chart--fill': fillHeight }">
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

    <v-card-text class="chart-body pa-2">
      <div class="chart-plot-row">
        <ViewerViewportScrollbar
          vertical
          unit=""
          v-bind="verticalRange"
          :minimum-extent="minimumVerticalExtent"
          @scroll="scrollVerticalViewport"
          @resize="resizeVerticalViewport"
        />
        <v-responsive
          class="chart-responsive"
          :aspect-ratio="expanded || fillHeight ? undefined : combined ? 16 / 6 : 16 / 7"
        >
          <div class="chart-stage">
            <div
              ref="chartElement"
              class="h-100 w-100"
              :aria-label="`${title}图表，滚轮缩放横轴，Shift 加滚轮缩放纵轴，拖动平移横纵轴`"
            />
            <div v-if="!active" class="chart-empty text-medium-emphasis">
              {{ combined ? '四个通道均未绑定监视对象' : '未绑定监视对象' }}
            </div>
            <div
              v-if="tooltip"
              class="chart-tooltip bg-surface border rounded px-2 py-1 text-caption"
              :style="{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }"
              role="tooltip"
            >
              <strong>{{ tooltip.timestamp.toLocaleString() }} tick</strong>
              <div v-for="row in tooltip.rows" :key="row.name" class="d-flex ga-2">
                <span :style="{ color: row.color }">●</span><span>{{ row.name }}</span
                ><span class="ml-auto">{{ row.value }}</span>
              </div>
            </div>
          </div>
        </v-responsive>
      </div>
      <div
        class="chart-horizontal-scrollbar"
        :style="{
          marginInlineStart: `${horizontalScrollbarInsets.start}px`,
          marginInlineEnd: `${horizontalScrollbarInsets.end}px`,
        }"
      >
        <ViewerViewportScrollbar
          v-bind="viewportRange"
          :minimum-extent="minimumTimeWindowMs"
          @scroll="scrollViewport"
          @resize="resizeViewport"
        />
      </div>
    </v-card-text>
  </v-card>
</template>

<style scoped>
.channel-chart--fill {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.channel-chart--fill .chart-body,
.channel-chart--fill .chart-plot-row,
.channel-chart--fill .chart-responsive {
  flex: 1;
  min-height: 0;
}

.chart-body {
  display: flex;
  flex-direction: column;
}

.chart-horizontal-scrollbar {
  flex-shrink: 0;
}

.chart-plot-row {
  display: flex;
  min-height: 0;
}
.channel-chart--expanded .chart-plot-row {
  flex: 1;
}

.chart-stage {
  position: absolute;
  inset: 0;
}

.chart-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: none;
}
.chart-tooltip {
  position: absolute;
  z-index: 1;
  width: 220px;
  max-width: 100%;
  pointer-events: none;
}
.chart-stage :deep(.uplot) {
  font-family: inherit;
}
.chart-stage :deep(.u-cursor-x),
.chart-stage :deep(.u-cursor-y) {
  border-color: rgb(var(--v-theme-secondary));
}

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
