<script setup lang="ts">
import { computed, onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import LogColumnResizeHandle from '@/features/debug-log/components/LogColumnResizeHandle.vue'
import LogHighlightedText from '@/features/debug-log/components/LogHighlightedText.vue'
import DebugLogToolbar from '@/features/debug-log/components/DebugLogToolbar.vue'
import { formatLogReceivedTime } from '@/features/debug-log/services/logReceivedTime'
import type { FormattedLogRow } from '@/features/debug-log/services/logCsvExport'
import { useDebugLogStore } from '@/stores/debugLog'
import { useToastStore } from '@/stores/toast'

const log = useDebugLogStore()
const toast = useToastStore()

watch(
  () => log.persistenceWarning,
  (warning) => {
    if (warning) toast.show(warning, 'warning')
  },
  { immediate: true },
)

const props = defineProps<{
  active: boolean
}>()

const today = ref(new Date().setHours(0, 0, 0, 0))
const dateTimer = window.setInterval(() => {
  today.value = new Date().setHours(0, 0, 0, 0)
}, 1000)
onScopeDispose(() => window.clearInterval(dateTimer))
const formattedRows = new WeakMap<
  (typeof log.rows)[number],
  { day: number; formatted: FormattedLogRow }
>()
const rows = computed(() => {
  const day = today.value
  return log.rows.map((row) => {
    const cached = formattedRows.get(row)
    if (cached?.day === day) return cached.formatted
    const fields = [formatLogReceivedTime(row.receivedAt, day), ...row.text.split('\t')]
    const formatted = { receivedAt: row.receivedAt, fields }
    formattedRows.set(row, { day, formatted })
    return formatted
  })
})

function clearLogs() {
  const count = log.rows.length
  if (!count) return
  log.clear()
  toast.show(`已清除 ${count} 条调试日志`)
}
const columnCount = computed(() =>
  rows.value.reduce((max, row) => Math.max(max, row.fields.length), 1),
)
const search = ref({ query: '', column: -1 })
const visibleRows = computed(() => {
  const { query, column } = search.value
  if (!query) return rows.value
  const keyword = query.toLowerCase()
  return rows.value.filter(({ fields }) =>
    column === -1
      ? fields.some((field) => field.toLowerCase().includes(keyword))
      : fields[column]?.toLowerCase().includes(keyword),
  )
})
const columnWidths = ref<Record<number, number>>({})
const scrollbarWidth = ref(0)
const widths = computed(() =>
  Array.from(
    { length: columnCount.value },
    (_, index) =>
      columnWidths.value[index] ??
      (index === 0 ? 224 : index === columnCount.value - 1 ? 480 : 112),
  ),
)
const columnLayout = computed(() => widths.value.map((width) => `${width}px`).join(' '))
const minimumWidth = computed(() =>
  widths.value.reduce((sum, width) => sum + width, scrollbarWidth.value),
)
const rowHeight = 36
const following = ref(true)
const scroller = useTemplateRef('scroller')
let followFrame: number | undefined

function scrollToLatest() {
  const element = scroller.value?.$el as HTMLElement | undefined
  if (!element || !props.active || !following.value) return
  element.scrollTop = element.scrollHeight
}

function scheduleFollow() {
  if (followFrame !== undefined || !props.active || !following.value) return
  followFrame = requestAnimationFrame(() => {
    followFrame = undefined
    scrollToLatest()
  })
}

function onWheel(event: WheelEvent) {
  if (event.deltaY !== 0) following.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
    following.value = false
  }
}

function onPointerdown(event: PointerEvent) {
  if (event.target === event.currentTarget) following.value = false
}

function toggleFollowing() {
  following.value = !following.value
  if (following.value) scheduleFollow()
}

watch([visibleRows, () => props.active, following], scheduleFollow, { flush: 'post' })
onScopeDispose(() => {
  if (followFrame !== undefined) cancelAnimationFrame(followFrame)
})

watch(
  scroller,
  (component, _, onCleanup) => {
    const viewport = component?.$el as HTMLElement | undefined
    const content = viewport?.firstElementChild
    if (!viewport || !content) return

    // Follow once the virtual list's spacers reflect the new content height.
    const observer = new ResizeObserver(() => {
      scrollbarWidth.value = viewport.offsetWidth - viewport.clientWidth
      scheduleFollow()
    })
    observer.observe(viewport)
    observer.observe(content)
    onCleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)
</script>

<template>
  <Teleport to="#workspace-tools">
    <div v-show="active">
      <DebugLogToolbar
        v-model:search="search"
        :column-count="columnCount"
        :following="following"
        :rows="visibleRows"
        :cached-rows="log.rows"
        @toggle-following="toggleFollowing"
        @clear="clearLogs"
      />
    </div>
  </Teleport>
  <v-container fluid class="log-panel d-flex flex-column pa-3">
    <div v-if="search.query" class="text-caption text-medium-emphasis pb-2">
      {{ visibleRows.length }} 条匹配
    </div>
    <v-divider />
    <div
      role="table"
      aria-label="调试日志"
      :aria-rowcount="visibleRows.length + 1"
      class="log-table d-flex flex-column flex-grow-1"
      :style="{
        '--log-columns': columnLayout,
        '--log-row-height': `${rowHeight}px`,
        '--log-min-width': `${minimumWidth}px`,
      }"
    >
      <div class="log-row log-header" role="row">
        <LogColumnResizeHandle
          v-for="(width, index) in widths"
          :key="index"
          :width="width"
          :label="index === 0 ? '接收时间列' : `日志字段 ${index} 列`"
          @update:width="columnWidths[index] = $event"
        />
      </div>
      <v-virtual-scroll
        ref="scroller"
        :items="visibleRows"
        :item-height="rowHeight"
        class="log-scroll flex-grow-1"
        role="rowgroup"
        tabindex="0"
        @scroll.passive="scheduleFollow"
        @wheel.passive="onWheel"
        @keydown="onKeydown"
        @pointerdown="onPointerdown"
        @touchmove.passive="following = false"
      >
        <template #default="{ item, index }">
          <div class="log-row log-entry" role="row" :aria-rowindex="index + 2">
            <span
              v-for="column in columnCount"
              :key="column"
              role="cell"
              :title="item.fields[column - 1]"
            >
              <LogHighlightedText
                :text="item.fields[column - 1] ?? ''"
                :query="search.column === -1 || search.column === column - 1 ? search.query : ''"
              />
            </span>
          </div>
        </template>
      </v-virtual-scroll>
      <div v-if="visibleRows.length === 0" class="text-center text-medium-emphasis py-3">
        {{ search.query ? '没有匹配的日志' : '暂无调试日志' }}
      </div>
    </div>
  </v-container>
</template>

<style scoped>
.log-panel {
  height: calc(100dvh - var(--v-layout-top, 0px));
}

.log-table {
  min-height: 0;
  overflow-x: auto;
  background: rgb(var(--v-theme-surface));
}

.log-scroll {
  min-height: 0;
  overflow-anchor: none;
}

.log-header,
.log-scroll {
  scrollbar-gutter: stable;
  min-width: max(100%, var(--log-min-width));
}

.log-row.log-header {
  height: 20px;
  overflow: hidden;
  flex-shrink: 0;
}

.log-row {
  display: grid;
  grid-template-columns: var(--log-columns);
  align-items: center;
  height: var(--log-row-height);
  border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.log-entry {
  font-family: inherit;
}

.log-row > span {
  overflow: hidden;
  padding-inline: 16px;
  white-space: pre;
  text-overflow: ellipsis;
}
</style>
