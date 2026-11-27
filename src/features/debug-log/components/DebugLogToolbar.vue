<script setup lang="ts">
import { computed } from 'vue'
import LogClearDialog from './LogClearDialog.vue'
import LogExportDialog from './LogExportDialog.vue'
import LogSearchDialog from './LogSearchDialog.vue'
import type { FormattedLogRow } from '@/features/debug-log/services/logCsvExport'

const search = defineModel<{ query: string; column: number }>('search', { required: true })
const props = defineProps<{
  columnCount: number
  following: boolean
  rows: readonly FormattedLogRow[]
  cachedRows: readonly { receivedAt: number }[]
}>()
defineEmits<{ toggleFollowing: []; clear: [] }>()
const followLabel = computed(() => (props.following ? '解锁日志滚动' : '锁定到最新日志'))
</script>

<template>
  <div class="d-flex align-center" role="toolbar" aria-label="调试日志工具">
    <LogSearchDialog v-model:search="search" :column-count="columnCount" />
    <v-btn
      v-tooltip:bottom="followLabel"
      :icon="following ? 'mdi-lock' : 'mdi-lock-open-outline'"
      :aria-label="followLabel"
      variant="text"
      @click="$emit('toggleFollowing')"
    />
    <LogExportDialog :rows="rows" :cached-rows="cachedRows" :filtered="Boolean(search.query)" />
    <LogClearDialog :count="cachedRows.length" @confirm="$emit('clear')" />
  </div>
</template>
