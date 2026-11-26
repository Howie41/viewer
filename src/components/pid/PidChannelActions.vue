<script setup lang="ts">
import { UNUSED_VIEWER_ID } from '@/protocol/pidProtocol'

defineProps<{
  channelId: number
  viewerId: number
  enabled: boolean
}>()

const emit = defineEmits<{
  selectPid: [channelId: number]
  tunePid: [viewerId: number]
}>()
</script>

<template>
  <v-btn
    icon="mdi-tune"
    :aria-label="`调节通道 ${channelId} 的参数`"
    title="调节参数"
    :disabled="!enabled || viewerId === UNUSED_VIEWER_ID"
    size="small"
    variant="text"
    @click="emit('tunePid', viewerId)"
  />
  <v-btn
    icon="mdi-list-box-outline"
    :aria-label="`为通道 ${channelId} 选择 Viewer 实例`"
    title="选择 Viewer 实例"
    :disabled="!enabled"
    size="small"
    variant="text"
    @click="emit('selectPid', channelId)"
  />
</template>
