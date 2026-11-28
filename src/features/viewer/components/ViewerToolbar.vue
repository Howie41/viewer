<script setup lang="ts">
import { computed } from 'vue'
import ViewerHistoryDialog from './ViewerHistoryDialog.vue'

const props = defineProps<{
  hasActiveChannels: boolean
  allPaused: boolean
  canConfigure: boolean
  refreshing: boolean
}>()
defineEmits<{ start: []; pause: []; select: []; refresh: [] }>()
const showPlay = computed(() => props.allPaused || !props.hasActiveChannels)
const playbackLabel = computed(() => (showPlay.value ? '全部播放' : '全部暂停'))
</script>

<template>
  <div class="d-flex align-center" role="toolbar" aria-label="Viewer 监视工具">
    <v-btn
      v-tooltip:bottom="playbackLabel"
      :icon="showPlay ? 'mdi-play' : 'mdi-pause'"
      :aria-label="playbackLabel"
      variant="text"
      color="primary"
      :disabled="!hasActiveChannels"
      @click="showPlay ? $emit('start') : $emit('pause')"
    />
    <v-btn
      v-tooltip:bottom="'通道选择'"
      icon="mdi-list-box-outline"
      aria-label="通道选择"
      variant="text"
      :disabled="!canConfigure"
      @click="$emit('select')"
    />
    <ViewerHistoryDialog />
    <v-btn
      v-tooltip:bottom="'刷新监视通道'"
      icon="mdi-refresh"
      aria-label="刷新监视通道"
      variant="text"
      :disabled="!canConfigure"
      :loading="refreshing"
      @click="$emit('refresh')"
    />
  </div>
</template>
