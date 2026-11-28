<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    min: number
    max: number
    start: number
    end: number
    minimumExtent: number
    vertical?: boolean
    unit?: string
  }>(),
  { vertical: false, unit: 'tick' },
)
const emit = defineEmits<{ scroll: [start: number]; resize: [start: number, end: number] }>()
const element = ref<HTMLDivElement>()
const length = ref(0)
const total = computed(() => Math.max(0, props.max - props.min))
const extent = computed(() => Math.max(0, props.end - props.start))
const travel = computed(() => Math.max(0, total.value - extent.value))
const minimumExtent = computed(() => Math.min(total.value, props.minimumExtent))
const thumbLength = computed(() =>
  Math.min(
    length.value,
    Math.max(30, total.value > 0 ? (length.value * extent.value) / total.value : length.value),
  ),
)
const offset = computed(() =>
  travel.value > 0
    ? ((length.value - thumbLength.value) *
        Math.max(0, Math.min(travel.value, props.start - props.min))) /
      travel.value
    : 0,
)
const thumbOffset = computed(() =>
  props.vertical ? length.value - thumbLength.value - offset.value : offset.value,
)
const thumbStyle = computed(() =>
  props.vertical
    ? { top: `${thumbOffset.value}px`, height: `${thumbLength.value}px` }
    : { left: `${thumbOffset.value}px`, width: `${thumbLength.value}px` },
)
const description = computed(() => {
  const format = (value: number) =>
    props.unit === 'tick'
      ? Math.round(value).toLocaleString()
      : value.toLocaleString(undefined, { maximumSignificantDigits: 8 })
  return `${format(props.start)}–${format(props.end)}${props.unit ? ` ${props.unit}` : ''}`
})
type Part = 'start' | 'end' | 'move'
let drag:
  | { part: Part; pointerId: number; coordinate: number; start: number; end: number; scale: number }
  | undefined
let observer: ResizeObserver | undefined

function edgeStyle(edge: 'start' | 'end') {
  const atEnd = props.vertical ? edge === 'start' : edge === 'end'
  const position = Math.max(0, thumbOffset.value + (atEnd ? thumbLength.value - 10 : 0))
  return props.vertical ? { top: `${position}px` } : { left: `${position}px` }
}
function coordinate(event: PointerEvent) {
  return props.vertical ? -event.clientY : event.clientX
}
function change(part: Part, value: number) {
  if (part === 'move') {
    emit('scroll', Math.max(props.min, Math.min(value, props.max - extent.value)))
  } else {
    const start =
      part === 'start'
        ? Math.max(props.min, Math.min(value, props.end - minimumExtent.value))
        : props.start
    const end =
      part === 'end'
        ? Math.min(props.max, Math.max(value, props.start + minimumExtent.value))
        : props.end
    emit('resize', start, end)
  }
}
function startDrag(event: PointerEvent, part: Part) {
  if (event.button !== 0 || length.value === 0) return
  if (part === 'move' ? travel.value <= 0 : total.value <= minimumExtent.value) return
  event.preventDefault()
  event.stopPropagation()
  const handle = event.currentTarget as HTMLButtonElement
  handle.focus()
  handle.setPointerCapture(event.pointerId)
  drag = {
    part,
    pointerId: event.pointerId,
    coordinate: coordinate(event),
    start: props.start,
    end: props.end,
    scale:
      part === 'move'
        ? travel.value / Math.max(1, length.value - thumbLength.value)
        : total.value / length.value,
  }
}
function moveDrag(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId) return
  const original = drag.part === 'end' ? drag.end : drag.start
  change(drag.part, original + (coordinate(event) - drag.coordinate) * drag.scale)
}
function stopDrag() {
  drag = undefined
}
function keyChange(event: KeyboardEvent, part: Part) {
  const step = Math.max(props.unit === 'tick' ? 1 : minimumExtent.value, total.value / 100)
  const current = part === 'end' ? props.end : props.start
  let value: number
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') value = current - step
  else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') value = current + step
  else if (event.key === 'Home')
    value = part === 'end' ? props.start + minimumExtent.value : props.min
  else if (event.key === 'End')
    value =
      part === 'start'
        ? props.end - minimumExtent.value
        : part === 'end'
          ? props.max
          : props.max - extent.value
  else return
  event.preventDefault()
  change(part, value)
}
function jump(event: PointerEvent) {
  if (event.button !== 0 || travel.value <= 0 || !element.value) return
  const bounds = element.value.getBoundingClientRect()
  const ratio = props.vertical
    ? (bounds.bottom - event.clientY) / bounds.height
    : (event.clientX - bounds.left) / bounds.width
  change('move', props.min + ratio * total.value - extent.value / 2)
}
onMounted(() => {
  observer = new ResizeObserver(() => {
    length.value = props.vertical
      ? (element.value?.clientHeight ?? 0)
      : (element.value?.clientWidth ?? 0)
  })
  if (element.value) observer.observe(element.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div
    ref="element"
    v-tooltip:bottom="description"
    class="viewport-scrollbar"
    :class="{ 'viewport-scrollbar--vertical': vertical }"
    @pointerdown="jump"
  >
    <div class="viewport-track" />
    <button
      class="viewport-thumb"
      :style="thumbStyle"
      type="button"
      role="slider"
      :aria-label="vertical ? '纵向视口滚动条' : '横向视口滚动条'"
      :aria-orientation="vertical ? 'vertical' : 'horizontal'"
      :aria-valuemin="min"
      :aria-valuemax="Math.max(min, max - extent)"
      :aria-valuenow="start"
      :aria-valuetext="description"
      :disabled="travel <= 0"
      @pointerdown="startDrag($event, 'move')"
      @pointermove="moveDrag"
      @pointerup="stopDrag"
      @pointercancel="stopDrag"
      @lostpointercapture="stopDrag"
      @keydown="keyChange($event, 'move')"
    />
    <button
      v-for="edge in ['start', 'end'] as const"
      :key="edge"
      class="viewport-resize-handle"
      :style="edgeStyle(edge)"
      type="button"
      role="slider"
      :aria-label="
        vertical
          ? edge === 'start'
            ? '调整纵轴最小值'
            : '调整纵轴最大值'
          : edge === 'start'
            ? '调整视口起点'
            : '调整视口终点'
      "
      :aria-orientation="vertical ? 'vertical' : 'horizontal'"
      :aria-valuemin="edge === 'start' ? min : start + minimumExtent"
      :aria-valuemax="edge === 'end' ? max : end - minimumExtent"
      :aria-valuenow="edge === 'start' ? start : end"
      :disabled="total <= minimumExtent"
      @pointerdown="startDrag($event, edge)"
      @pointermove="moveDrag"
      @pointerup="stopDrag"
      @pointercancel="stopDrag"
      @lostpointercapture="stopDrag"
      @keydown="keyChange($event, edge)"
    />
  </div>
</template>

<style scoped>
.viewport-scrollbar {
  position: relative;
  flex: 0 0 22px;
  height: 22px;
  touch-action: none;
}
.viewport-scrollbar--vertical {
  width: 22px;
  height: auto;
  align-self: stretch;
}
.viewport-track {
  position: absolute;
  inset: 7px 0;
  border-radius: 4px;
  background: rgb(var(--v-theme-surface-variant));
}
.viewport-scrollbar--vertical .viewport-track {
  inset: 0 7px;
}
.viewport-thumb {
  position: absolute;
  top: 7px;
  height: 8px;
  border-radius: 4px;
  background: rgb(var(--v-theme-primary));
  cursor: grab;
  touch-action: none;
}
.viewport-scrollbar--vertical .viewport-thumb {
  left: 7px;
  top: auto;
  width: 8px;
  height: auto;
}
.viewport-thumb:active {
  cursor: grabbing;
}
.viewport-thumb:disabled {
  cursor: default;
  opacity: var(--v-disabled-opacity);
}
.viewport-resize-handle {
  position: absolute;
  top: 5px;
  width: 10px;
  height: 12px;
  border-radius: 3px;
  background: rgb(var(--v-theme-primary));
  cursor: ew-resize;
  touch-action: none;
}
.viewport-resize-handle::after {
  content: '';
  position: absolute;
  inset: 3px 4px;
  background: rgb(var(--v-theme-on-primary));
}
.viewport-scrollbar--vertical .viewport-resize-handle {
  top: auto;
  left: 5px;
  width: 12px;
  height: 10px;
  cursor: ns-resize;
}
.viewport-scrollbar--vertical .viewport-resize-handle::after {
  inset: 4px 3px;
}
.viewport-resize-handle:disabled {
  visibility: hidden;
}
</style>
